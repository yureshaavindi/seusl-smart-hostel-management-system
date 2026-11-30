import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/auth.js';
import Allocation from '../models/Allocation.js';
import AnnualFeeObligation from '../models/AnnualFeeObligation.js';
import DemoFeeTransaction from '../models/DemoFeeTransaction.js';
import FeePayment from '../models/FeePayment.js';
import AuditLog from '../models/AuditLog.js';
import HostelRoom from '../models/HostelRoom.js';
import User from '../models/User.js';
import PortalNotification from '../models/PortalNotification.js';
import { configuredAcademicYear, initializeAnnualFeeModels, summarizeObligation, syncAnnualFeeObligation } from '../services/annualFees.js';
import { randomUUID } from 'node:crypto';
import { createImageUpload, normalizeUploadImage } from '../services/imageUpload.js';
import { hostelAiConfigured } from '../services/hostelAi.js';
import { matchesReceiptScan, scanFeeReceipt, signReceiptScan } from '../services/receiptScan.js';

const router = Router();
const paymentSchema = z.object({
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  receiptReference: z.string().trim().max(160).optional().default('')
});
const cashPaymentSchema = z.object({
  obligationId: z.string().refine(value => mongoose.isValidObjectId(value), 'Invalid fee obligation identifier.'),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Payment date must use YYYY-MM-DD format.')
    .refine(value => {
      const date = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
    }, 'Enter a valid payment date.'),
  notes: z.string().trim().max(500).optional().default('')
});
const reviewSchema = z.object({ status: z.enum(['Verified', 'Rejected']) });
const demoAmountSchema = z.object({ amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
const demoOutcomeSchema = z.object({ outcome: z.enum(['Success', 'Failure', 'Cancel']) });
const idempotencyKeySchema = z.string().uuid();
const receiptScanLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  keyGenerator: req => String(req.user._id),
  standardHeaders: 'draft-8',
  legacyHeaders: false
});
const receiptUploadOptions = {
  field: 'receipt',
  sizeMessage: 'The receipt image must be 3 MB or smaller.',
  formatMessage: 'Upload one JPEG, PNG, or WebP receipt image.'
};
const parseReceiptScan = createImageUpload({ ...receiptUploadOptions, maxFields: 1 });
const parseReceiptUpload = createImageUpload({ ...receiptUploadOptions, maxFields: 3 });

const pendingStudentPayment = (id, student) => ({
  _id: id, student, paymentMethod: 'Student Submission', status: 'Pending Verification', hasReceiptImage: { $ne: true }
});
const invalidReceiptScan = { success: false, code: 'RECEIPT_SCAN_REQUIRED' };

// Simulations (including legacy Demo Card receipts) never reserve real funds.
async function reservedFeeTotal(obligationId, session) {
  const recorded = await FeePayment.aggregate([
    { $match: { obligation: obligationId, paymentMethod: { $ne: 'Demo Card' }, status: { $in: ['Pending Verification', 'Verified'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]).session(session);
  return recorded[0]?.total || 0;
}

async function expireDemoTransactions(filter = {}) {
  const now = new Date();
  await DemoFeeTransaction.updateMany(
    { ...filter, status: 'Pending', expiresAt: { $lte: now } },
    { $set: { status: 'Cancelled', completedAt: now, failureReason: 'The demo checkout expired.' } }
  );
}

async function serializeFeePayments(obligations, payments) {
  const paymentsByObligation = new Map();
  for (const payment of payments) {
    const key = String(payment.obligation?._id || payment.obligation);
    paymentsByObligation.set(key, [...(paymentsByObligation.get(key) || []), payment]);
  }
  return obligations.map(item => ({
    ...summarizeObligation(item, paymentsByObligation.get(String(item._id)) || []),
    student: item.student,
    payments: paymentsByObligation.get(String(item._id)) || []
  }));
}

router.get('/student/fees', requireAuth, requireRole('student'), async (req, res, next) => {
  try {
    const academicYear = configuredAcademicYear();
    await initializeAnnualFeeModels();
    const allocation = await Allocation.findOne({ student: req.user._id, status: 'Active' }).lean();
    if (allocation) {
      const room = await HostelRoom.findById(allocation.room).lean();
      if (room) await syncAnnualFeeObligation({ student: req.user, allocation, room, academicYear });
    }
    await expireDemoTransactions({ student: req.user._id });
    const [obligations, payments, demoTransactions] = await Promise.all([
      AnnualFeeObligation.find({ student: req.user._id }).sort({ academicYear: -1 }).lean(),
      FeePayment.find({ student: req.user._id }).populate('receivedBy', 'fullName registrationNumber').sort({ submittedAt: -1 }).lean(),
      DemoFeeTransaction.find({ student: req.user._id }).sort({ createdAt: -1 }).lean()
    ]);
    const paymentsByObligation = new Map();
    for (const payment of payments) {
      const key = String(payment.obligation);
      paymentsByObligation.set(key, [...(paymentsByObligation.get(key) || []), payment]);
    }
    return res.json({ success: true, academicYear, student: { fullName: req.user.fullName, registrationNumber: req.user.registrationNumber }, obligations: obligations.map(item => ({
      ...summarizeObligation(item, paymentsByObligation.get(String(item._id)) || []),
      payments: paymentsByObligation.get(String(item._id)) || []
    })), payments, demoTransactions });
  } catch (error) { return next(error); }
});

router.post('/student/fees/receipt-scan', requireAuth, requireRole('student'), receiptScanLimiter, parseReceiptScan, async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!req.file?.buffer?.length) {
    return res.status(400).json({ success: false, message: 'Upload one JPEG, PNG, or WebP receipt image.' });
  }
  if (!hostelAiConfigured() || !process.env.JWT_SECRET) {
    return res.status(503).json({ success: false, code: 'RECEIPT_SCAN_UNAVAILABLE' });
  }
  const paymentId = req.body?.paymentId;
  if (paymentId !== undefined && (typeof paymentId !== 'string' || !mongoose.isValidObjectId(paymentId))) {
    return res.status(400).json({ success: false, message: 'Invalid payment identifier.' });
  }
  const academicYear = configuredAcademicYear();
  try {
    if (paymentId) {
      if (!await FeePayment.exists(pendingStudentPayment(paymentId, req.user._id))) {
        return res.status(404).json({ success: false, code: 'RECEIPT_PAYMENT_NOT_FOUND' });
      }
    } else if (!await AnnualFeeObligation.exists({ student: req.user._id, academicYear, status: 'Active' })) {
      return res.status(409).json({ success: false, message: 'A confirmed active room allocation is required before submitting a fee payment.' });
    }
    let photo;
    try {
      photo = await normalizeUploadImage(req.file.buffer);
    } catch (error) {
      if (error.code === 'PHOTO_PROCESSOR_UNAVAILABLE') return next(error);
      return res.status(400).json({ success: false, message: 'Choose a valid JPEG, PNG, or WebP receipt image of up to 16 megapixels.' });
    }
    const result = await scanFeeReceipt(photo);
    if (!result) return res.status(503).json({ success: false, code: 'RECEIPT_SCAN_UNAVAILABLE' });
    const { isBankReceipt, ...details } = result;
    if (!isBankReceipt) return res.status(422).json({ success: false, code: 'NOT_A_BANK_RECEIPT' });
    if (details.currency === 'other') {
      return res.status(422).json({ success: false, message: 'Choose a receipt for a payment in Sri Lankan rupees.' });
    }
    if (!details.receiptReference && !details.receiptDate) {
      return res.status(422).json({ success: false, message: 'The receipt details could not be read. Try a clearer image or enter them manually.' });
    }
    const receiptToken = signReceiptScan(req.file.buffer, req.user._id, paymentId || academicYear);
    return res.json({ success: true, details, receiptToken });
  } catch (error) { return next(error); }
});

router.get('/fees/payments/:id/receipt', requireAuth, requireRole('student', 'admin'), async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Receipt image not found.' });
  try {
    const payment = await FeePayment.findOne({
      _id: req.params.id, paymentMethod: 'Student Submission', hasReceiptImage: true,
      ...(req.user.role === 'student' && { student: req.user._id })
    }).select('+receiptImage');
    if (!payment?.receiptImage) return res.status(404).json({ success: false, message: 'Receipt image not found.' });
    return res.set('Content-Disposition', 'inline; filename="bank-receipt.jpg"').type('image/jpeg').send(Buffer.from(payment.receiptImage));
  } catch (error) { return next(error); }
});

router.post('/student/fees/payments/:id/receipt', requireAuth, requireRole('student'), parseReceiptUpload, async (req, res, next) => {
  const id = req.params.id;
  if (!mongoose.isValidObjectId(id)) return res.status(404).json({ success: false, code: 'RECEIPT_PAYMENT_NOT_FOUND' });
  if (!matchesReceiptScan(req.body?.receiptToken, req.file?.buffer, req.user._id, id)) {
    return res.status(422).json(invalidReceiptScan);
  }
  try {
    const receiptImage = await normalizeUploadImage(req.file.buffer);
    const result = await FeePayment.updateOne(pendingStudentPayment(id, req.user._id), {
      $set: { receiptImage, hasReceiptImage: true }
    });
    if (!result.modifiedCount) return res.status(404).json({ success: false, code: 'RECEIPT_PAYMENT_NOT_FOUND' });
    return res.json({ success: true, message: 'Receipt photo attached for administrator review.' });
  } catch (error) { return next(error); }
});

router.post('/student/fees/payments', requireAuth, requireRole('student'), parseReceiptUpload, async (req, res, next) => {
  const withReceipt = req.is('multipart/form-data');
  const amount = withReceipt && typeof req.body?.amount === 'string' ? Number(req.body.amount) : undefined;
  const parsed = paymentSchema.safeParse(withReceipt ? { ...req.body, amount } : req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  const academicYear = configuredAcademicYear();
  if (withReceipt && !matchesReceiptScan(req.body?.receiptToken, req.file?.buffer, req.user._id, academicYear)) {
    return res.status(422).json(invalidReceiptScan);
  }
  let session;
  try {
    const receiptImage = withReceipt ? await normalizeUploadImage(req.file.buffer) : undefined;
    await initializeAnnualFeeModels();
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      const obligation = await AnnualFeeObligation.findOne({ student: req.user._id, academicYear, status: 'Active' }).session(session);
      if (!obligation) { result = { kind: 'no-obligation' }; return; }
      await AnnualFeeObligation.updateOne({ _id: obligation._id, status: 'Active' }, { $inc: { paymentWriteVersion: 1 } }, { session });
      const reserved = await reservedFeeTotal(obligation._id, session);
      const available = Math.max(0, obligation.annualStudentFee - reserved);
      if (parsed.data.amount > available) { result = { kind: 'amount-exceeds-balance', available }; return; }
      const [payment] = await FeePayment.create([{
        student: req.user._id, obligation: obligation._id,
        amount: parsed.data.amount, receiptReference: parsed.data.receiptReference,
        ...(receiptImage && { receiptImage, hasReceiptImage: true }),
        status: 'Pending Verification'
      }], { session });
      const administrators = await User.find({
        role: 'admin', status: 'Approved', isActive: true, isRemoved: { $ne: true }
      }).select('_id').session(session).lean();
      await PortalNotification.create([
        {
          recipient: req.user._id, kind: 'payment',
          title: 'Payment receipt submitted',
          body: 'Your payment receipt is awaiting verification.',
          payment: payment._id
        },
        ...administrators.map(admin => ({
          recipient: admin._id, kind: 'payment',
          title: 'New payment receipt submitted',
          body: 'A student payment receipt is awaiting verification.',
          payment: payment._id
        }))
      ], { session, ordered: true });
      result = { kind: 'created', payment };
    });
    if (result?.kind === 'no-obligation') return res.status(409).json({ success: false, code: 'NO_ACTIVE_OBLIGATION', message: 'A confirmed active room allocation is required before submitting a fee payment.' });
    if (result?.kind === 'amount-exceeds-balance') return res.status(409).json({ success: false, code: 'AMOUNT_EXCEEDS_BALANCE', message: `The submitted amount exceeds the remaining unpaid or unsubmitted balance of LKR ${result.available}.` });
    return res.status(201).json({ success: true, message: 'Payment receipt submitted for administrator verification.', payment: result.payment });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.post('/student/fees/demo-transactions', requireAuth, requireRole('student'), async (req, res, next) => {
  const parsed = demoAmountSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  const idempotencyKey = idempotencyKeySchema.safeParse(req.get('Idempotency-Key'));
  if (!idempotencyKey.success) return res.status(400).json({ success: false, message: 'A valid Idempotency-Key UUID is required.' });
  let session;
  try {
    await initializeAnnualFeeModels();
    const academicYear = configuredAcademicYear();
    const existing = await DemoFeeTransaction.findOne({ student: req.user._id, idempotencyKey: idempotencyKey.data }).lean();
    if (existing) {
      if (existing.amount !== parsed.data.amount) return res.status(409).json({ success: false, code: 'IDEMPOTENCY_KEY_REUSED', message: 'This request key was already used with a different amount.' });
      return res.status(200).json({ success: true, transaction: existing, replayed: true });
    }

    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      const obligation = await AnnualFeeObligation.findOne({
        student: req.user._id, academicYear, status: 'Active'
      }).session(session);
      if (!obligation) { result = { kind: 'no-obligation' }; return; }
      const allocation = await Allocation.findOne({
        _id: obligation.allocation, student: req.user._id, status: 'Active',
        hostelType: obligation.hostelType, villa: obligation.villa
      }).session(session);
      if (!allocation) { result = { kind: 'no-allocation' }; return; }
      await AnnualFeeObligation.updateOne({ _id: obligation._id, status: 'Active' }, { $inc: { paymentWriteVersion: 1 } }, { session });
      const reserved = await reservedFeeTotal(obligation._id, session);
      const available = Math.max(0, obligation.annualStudentFee - reserved);
      if (parsed.data.amount > available) { result = { kind: 'amount-exceeds-balance', available }; return; }
      const transaction = await DemoFeeTransaction.create([{
        transactionId: `DEMO-${randomUUID()}`,
        idempotencyKey: idempotencyKey.data,
        student: req.user._id,
        obligation: obligation._id,
        registrationNumber: req.user.registrationNumber,
        hostelType: obligation.hostelType,
        villa: obligation.villa,
        academicYear,
        paymentMethod: 'demo_card',
        amount: parsed.data.amount,
        isDemo: true,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
        status: 'Pending'
      }], { session });
      result = { kind: 'created', transaction: transaction[0] };
    });
    if (result?.kind === 'no-obligation') return res.status(409).json({ success: false, code: 'NO_ACTIVE_OBLIGATION', message: 'An active annual fee obligation is required to start a demo payment.' });
    if (result?.kind === 'no-allocation') return res.status(409).json({ success: false, code: 'NO_ACTIVE_ALLOCATION', message: 'An active room allocation is required to start a demo payment.' });
    if (result?.kind === 'amount-exceeds-balance') return res.status(409).json({ success: false, code: 'AMOUNT_EXCEEDS_BALANCE', message: `The amount exceeds the available annual fee balance of LKR ${result.available}.` });
    return res.status(201).json({ success: true, transaction: result.transaction, message: 'Demo transaction created. Choose a simulated checkout outcome.' });
  } catch (error) {
    if (error?.code === 11000) {
      const duplicate = await DemoFeeTransaction.findOne({ student: req.user._id, idempotencyKey: idempotencyKey.data }).lean();
      if (duplicate) {
        if (duplicate.amount !== parsed.data.amount) return res.status(409).json({ success: false, code: 'IDEMPOTENCY_KEY_REUSED', message: 'This request key was already used with a different amount.' });
        return res.status(200).json({ success: true, transaction: duplicate, replayed: true });
      }
    }
    return next(error);
  } finally { await session?.endSession(); }
});

router.post('/student/fees/demo-transactions/:transactionId/complete', requireAuth, requireRole('student'), async (req, res, next) => {
  const parsed = demoOutcomeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Choose Success, Failure, or Cancel.' });
  let session;
  try {
    await initializeAnnualFeeModels();
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      const transaction = await DemoFeeTransaction.findOne({
        transactionId: req.params.transactionId, student: req.user._id, isDemo: true
      }).session(session);
      if (!transaction) { result = { kind: 'not-found' }; return; }
      if (transaction.status !== 'Pending') { result = { kind: 'already-completed', transaction }; return; }
      if (transaction.expiresAt <= new Date()) {
        transaction.status = 'Cancelled';
        transaction.completedAt = new Date();
        transaction.failureReason = 'The demo checkout expired.';
        await transaction.save({ session });
        result = { kind: 'expired', transaction };
        return;
      }

      if (parsed.data.outcome !== 'Success') {
        transaction.status = parsed.data.outcome === 'Failure' ? 'Failed' : 'Cancelled';
        transaction.completedAt = new Date();
        await transaction.save({ session });
        result = { kind: 'completed', transaction };
        return;
      }

      const obligation = await AnnualFeeObligation.findOne({
        _id: transaction.obligation, student: req.user._id,
        academicYear: transaction.academicYear, status: 'Active'
      }).session(session);
      if (!obligation) { result = { kind: 'obligation-changed', transaction }; return; }
      const allocation = await Allocation.findOne({
        _id: obligation.allocation, student: req.user._id, status: 'Active',
        hostelType: transaction.hostelType, villa: transaction.villa
      }).session(session);
      if (!allocation) { result = { kind: 'obligation-changed', transaction }; return; }

      await AnnualFeeObligation.updateOne({ _id: obligation._id, status: 'Active' }, { $inc: { paymentWriteVersion: 1 } }, { session });
      const reserved = await reservedFeeTotal(obligation._id, session);
      const available = Math.max(0, obligation.annualStudentFee - reserved);
      if (transaction.amount > available) {
        transaction.status = 'Failed';
        transaction.completedAt = new Date();
        transaction.failureReason = 'The available balance changed before checkout completed.';
        await transaction.save({ session });
        result = { kind: 'balance-changed', transaction };
        return;
      }

      // Persist the simulated outcome only; no receipt or verified payment exists.
      transaction.status = 'Success';
      transaction.completedAt = new Date();
      await transaction.save({ session });
      result = { kind: 'completed', transaction };
    });
    if (result?.kind === 'not-found') return res.status(404).json({ success: false, message: 'Demo transaction not found.' });
    if (result?.kind === 'obligation-changed') return res.status(409).json({ success: false, code: 'OBLIGATION_CHANGED', message: 'The active fee obligation or allocation changed. Refresh fee records before retrying.' });
    if (result?.kind === 'already-completed') return res.json({ success: true, transaction: result.transaction, replayed: true });
    if (result?.kind === 'balance-changed') return res.json({ success: true, transaction: result.transaction, message: 'Demo payment failed because the available balance changed before checkout completed.' });
    if (result?.kind === 'expired') return res.json({ success: true, transaction: result.transaction, message: 'Demo checkout expired. Your balance was not changed.' });
    const message = result.transaction.status === 'Success'
      ? 'Demo payment succeeded. No real money was charged. Your fee balance was not changed.'
      : result.transaction.status === 'Failed'
        ? 'Demo payment failed. Your balance was not changed.'
        : 'Demo payment was cancelled. Your balance was not changed.';
    return res.json({ success: true, transaction: result.transaction, message });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.get('/warden/fees', requireAuth, requireRole('warden'), async (req, res, next) => {
  try {
    if (req.query.payment && !mongoose.isValidObjectId(req.query.payment)) return res.status(400).json({ success: false, message: 'Invalid payment record identifier.' });
    if (!req.user.hostelType || !req.user.assignedVilla) {
      return res.status(409).json({ success: false, message: 'This warden account needs an explicit hostel and villa assignment.' });
    }
    await initializeAnnualFeeModels();
    const academicYear = configuredAcademicYear();
    await expireDemoTransactions({ hostelType: req.user.hostelType, villa: req.user.assignedVilla });
    const allocations = await Allocation.find({
      hostelType: req.user.hostelType, villa: req.user.assignedVilla, status: 'Active'
    }).populate('student').populate('room').lean();
    await Promise.all(allocations.filter(allocation => allocation.student && allocation.room).map(allocation => {
      const student = allocation.student;
      return syncAnnualFeeObligation({
        student,
        allocation: { ...allocation, student: student._id },
        room: allocation.room,
        academicYear
      });
    }));
    const obligations = await AnnualFeeObligation.find({
      academicYear, status: 'Active', hostelType: req.user.hostelType, villa: req.user.assignedVilla
    }).populate('student', 'fullName registrationNumber').sort({ registrationNumber: 1 }).lean();
    const [currentPayments, demoTransactions] = await Promise.all([
      FeePayment.find({ obligation: { $in: obligations.map(item => item._id) } })
      .populate('student', 'fullName registrationNumber')
      .populate('receivedBy', 'fullName registrationNumber')
      .populate('obligation', 'academicYear roomId villa annualStudentFee status')
      .sort({ paymentDate: -1, submittedAt: -1 }).lean(),
      DemoFeeTransaction.find({ hostelType: req.user.hostelType, villa: req.user.assignedVilla })
        .populate('student', 'fullName registrationNumber').sort({ createdAt: -1 }).lean()
    ]);
    let payments = currentPayments;
    if (req.query.payment && !payments.some(item => String(item._id) === String(req.query.payment))) {
      const targetPayment = await FeePayment.findOne({ _id: req.query.payment, receivedBy: req.user._id })
        .populate('student', 'fullName registrationNumber')
        .populate('receivedBy', 'fullName registrationNumber')
        .populate('obligation', 'academicYear roomId villa annualStudentFee status')
        .lean();
      if (targetPayment) payments = [...payments, targetPayment];
    }
    const records = await serializeFeePayments(obligations, payments);
    const pendingByObligation = new Map();
    for (const payment of payments) {
      if (payment.paymentMethod === 'Demo Card' || payment.status !== 'Pending Verification' || !payment.obligation?._id) continue;
      const key = String(payment.obligation._id);
      pendingByObligation.set(key, (pendingByObligation.get(key) || 0) + payment.amount);
    }
    return res.json({
      success: true, academicYear, hostelType: req.user.hostelType, villa: req.user.assignedVilla,
      obligations: records.map(item => ({
        ...item,
        collectibleAmount: Math.max(0, item.annualStudentFee - item.verifiedPaidAmount - (pendingByObligation.get(String(item._id)) || 0))
      })),
      payments, demoTransactions
    });
  } catch (error) { return next(error); }
});

router.post('/warden/fees/payments', requireAuth, requireRole('warden'), async (req, res, next) => {
  const parsed = cashPaymentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  const idempotencyKey = req.get('Idempotency-Key');
  if (!idempotencyKeySchema.safeParse(idempotencyKey).success) {
    return res.status(400).json({ success: false, message: 'A valid Idempotency-Key UUID is required.' });
  }
  if (!req.user.hostelType || !req.user.assignedVilla) {
    return res.status(409).json({ success: false, message: 'This warden account needs an explicit hostel and villa assignment.' });
  }
  let session;
  try {
    await initializeAnnualFeeModels();
    await AuditLog.init();
    const existing = await FeePayment.findOne({ cashIdempotencyKey: idempotencyKey }).lean();
    if (existing) {
      const sameRequest = String(existing.obligation) === parsed.data.obligationId
        && existing.amount === parsed.data.amount
        && existing.paymentDate?.toISOString().slice(0, 10) === parsed.data.paymentDate
        && (existing.notes || '') === parsed.data.notes
        && String(existing.receivedBy) === String(req.user._id);
      if (!sameRequest) return res.status(409).json({ success: false, code: 'IDEMPOTENCY_KEY_REUSED', message: 'This request key has already been used for a different cash payment.' });
      return res.json({ success: true, replayed: true, message: 'This cash payment was already recorded.', payment: existing });
    }
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      const obligation = await AnnualFeeObligation.findOne({
        _id: parsed.data.obligationId,
        status: 'Active',
        hostelType: req.user.hostelType,
        villa: req.user.assignedVilla,
        academicYear: configuredAcademicYear()
      }).session(session);
      if (!obligation) { result = { kind: 'not-assigned' }; return; }
      const allocation = await Allocation.findOne({
        _id: obligation.allocation, student: obligation.student, status: 'Active',
        hostelType: req.user.hostelType, villa: req.user.assignedVilla
      }).session(session);
      if (!allocation) { result = { kind: 'not-assigned' }; return; }
      const student = await User.findOne({
        _id: obligation.student, role: 'student', status: 'Approved', isActive: true, isRemoved: { $ne: true }
      }).session(session);
      if (!student) { result = { kind: 'not-assigned' }; return; }
      await AnnualFeeObligation.updateOne({ _id: obligation._id, status: 'Active' }, { $inc: { paymentWriteVersion: 1 } }, { session });
      const reserved = await reservedFeeTotal(obligation._id, session);
      const available = Math.max(0, obligation.annualStudentFee - reserved);
      if (parsed.data.amount > available) { result = { kind: 'amount-exceeds-balance', available }; return; }
      const receiptNumber = `CASH-${randomUUID()}`;
      const [payment] = await FeePayment.create([{
        student: obligation.student,
        obligation: obligation._id,
        amount: parsed.data.amount,
        paymentMethod: 'Cash',
        receiptReference: receiptNumber,
        receiptNumber,
        cashIdempotencyKey: idempotencyKey,
        notes: parsed.data.notes,
        paymentDate: new Date(`${parsed.data.paymentDate}T00:00:00.000Z`),
        receivedBy: req.user._id,
        status: 'Verified',
        verifiedAt: new Date()
      }], { session });
      const administrators = await User.find({
        role: 'admin', status: 'Approved', isActive: true, isRemoved: { $ne: true }
      }).select('_id').session(session).lean();
      await PortalNotification.create([
        {
          recipient: student._id, kind: 'payment',
          title: 'Cash payment recorded',
          body: 'Your cash payment has been recorded and verified.',
          payment: payment._id
        },
        {
          recipient: req.user._id, kind: 'payment',
          title: 'Cash payment recorded',
          body: `Cash payment recorded for ${allocation.villa}.`,
          payment: payment._id
        },
        ...administrators.map(admin => ({
          recipient: admin._id, kind: 'payment',
          title: 'Cash payment recorded',
          body: `A cash payment was recorded for ${allocation.villa}.`,
          payment: payment._id
        }))
      ], { session, ordered: true });
      await AuditLog.create([{
        actor: req.user._id,
        target: obligation.student,
        action: 'cash-payment-recorded',
        metadata: {
          paymentId: payment._id,
          obligationId: obligation._id,
          receiptNumber,
          amount: payment.amount,
          paymentDate: payment.paymentDate,
          hostelType: obligation.hostelType,
          villa: obligation.villa
        }
      }], { session });
      result = { kind: 'created', payment };
    });
    if (result?.kind === 'not-assigned') {
      return res.status(404).json({ success: false, message: 'The student does not have an active fee obligation in your assigned hostel and villa.' });
    }
    if (result?.kind === 'amount-exceeds-balance') {
      return res.status(409).json({ success: false, code: 'AMOUNT_EXCEEDS_BALANCE', message: `The cash payment exceeds the remaining unpaid or unsubmitted balance of LKR ${result.available}.` });
    }
    return res.status(201).json({ success: true, message: 'Cash payment recorded and verified.', payment: result.payment });
  } catch (error) {
    if (error?.code === 11000 && error?.keyPattern?.receiptNumber) {
      return res.status(409).json({ success: false, code: 'DUPLICATE_RECEIPT_NUMBER', message: 'This receipt number has already been recorded.' });
    }
    if (error?.code === 11000 && error?.keyPattern?.cashIdempotencyKey) {
      const existing = await FeePayment.findOne({ cashIdempotencyKey: idempotencyKey }).lean();
      if (existing) {
        const sameRequest = String(existing.obligation) === parsed.data.obligationId
          && existing.amount === parsed.data.amount
          && existing.paymentDate?.toISOString().slice(0, 10) === parsed.data.paymentDate
          && (existing.notes || '') === parsed.data.notes
          && String(existing.receivedBy) === String(req.user._id);
        if (sameRequest) return res.json({ success: true, replayed: true, message: 'This cash payment was already recorded.', payment: existing });
        return res.status(409).json({ success: false, code: 'IDEMPOTENCY_KEY_REUSED', message: 'This request key has already been used for a different cash payment.' });
      }
    }
    return next(error);
  } finally { await session?.endSession(); }
});

router.get('/admin/fees', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    if (req.query.payment && !mongoose.isValidObjectId(req.query.payment)) return res.status(400).json({ success: false, message: 'Invalid payment record identifier.' });
    await initializeAnnualFeeModels();
    const academicYear = req.query.academicYear ? String(req.query.academicYear) : configuredAcademicYear();
    if (!/^\d{4}\/\d{4}$/.test(academicYear)) return res.status(400).json({ success: false, message: 'Academic year must use YYYY/YYYY format.' });
    const { hostelType, villa, paymentStatus } = req.query;
    if (hostelType && !['male', 'female'].includes(String(hostelType))) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
    if (villa && !['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'].includes(String(villa))) return res.status(400).json({ success: false, message: 'villa is invalid.' });
    if (paymentStatus && !['Paid', 'Partially Paid', 'Unpaid', 'Cancelled'].includes(String(paymentStatus))) return res.status(400).json({ success: false, message: 'paymentStatus is invalid.' });
    const obligations = await AnnualFeeObligation.find({
      academicYear,
      ...(hostelType ? { hostelType: String(hostelType) } : {}),
      ...(villa ? { villa: String(villa) } : {})
    }).populate('student', 'fullName registrationNumber hostelType').sort({ registrationNumber: 1 }).lean();
    const paymentsForYear = await FeePayment.find({ obligation: { $in: obligations.map(item => item._id) } })
      .populate('student', 'fullName registrationNumber')
      .populate('receivedBy', 'fullName registrationNumber')
      .populate('obligation', 'academicYear roomId villa annualStudentFee status')
      .sort({ submittedAt: -1 }).lean();
    const records = obligations.map(item => ({
      ...summarizeObligation(item, paymentsForYear.filter(payment => String(payment.obligation?._id || payment.obligation) === String(item._id))),
      student: item.student,
      payments: paymentsForYear.filter(payment => String(payment.obligation?._id || payment.obligation) === String(item._id))
    })).filter(item => !paymentStatus || item.paymentStatus === paymentStatus);
    const payments = records.flatMap(item => item.payments);
    if (req.query.payment && !payments.some(item => String(item._id) === String(req.query.payment))) {
      const targetPayment = await FeePayment.findById(req.query.payment)
        .populate('student', 'fullName registrationNumber')
        .populate('receivedBy', 'fullName registrationNumber')
        .populate('obligation', 'academicYear roomId villa annualStudentFee status')
        .lean();
      if (targetPayment) payments.push(targetPayment);
    }
    return res.json({
      success: true,
      academicYear,
      obligations: records,
      payments,
      totals: {
        collected: records.reduce((sum, item) => sum + item.verifiedPaidAmount, 0),
        outstanding: records.reduce((sum, item) => sum + item.outstandingAmount, 0)
      }
    });
  } catch (error) { return next(error); }
});

router.get('/admin/fees/demo-transactions', requireAuth, requireRole('admin'), async (req, res, next) => {
  const { hostelType, villa, status, student, from, to } = req.query;
  const page = Number.parseInt(req.query.page, 10) || 1;
  const limit = Math.min(100, Number.parseInt(req.query.limit, 10) || 50);
  if (page < 1 || limit < 1) return res.status(400).json({ success: false, message: 'Page and limit must be positive integers.' });
  if (hostelType && !['male', 'female'].includes(String(hostelType))) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
  if (villa && !['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'].includes(String(villa))) return res.status(400).json({ success: false, message: 'Invalid villa filter.' });
  if (status && !['Pending', 'Success', 'Failed', 'Cancelled'].includes(String(status))) return res.status(400).json({ success: false, message: 'Invalid demo transaction status.' });
  const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !Number.isNaN(new Date(`${value}T00:00:00Z`).valueOf()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if ((from && !validDay(from)) || (to && !validDay(to))) return res.status(400).json({ success: false, message: 'Date filters must use a valid YYYY-MM-DD date.' });
  if (from && to && from > to) return res.status(400).json({ success: false, message: 'The start date must not be after the end date.' });
  try {
    await initializeAnnualFeeModels();
    await expireDemoTransactions();
    const filter = { isDemo: true };
    if (hostelType) filter.hostelType = String(hostelType);
    if (villa) filter.villa = String(villa);
    if (status) filter.status = String(status);
    if (student) {
      const studentSearch = String(student).trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const matchingStudents = await User.find({
        role: 'student', $or: [
          { fullName: { $regex: studentSearch, $options: 'i' } },
          { registrationNumber: { $regex: studentSearch, $options: 'i' } }
        ]
      }).select('_id').limit(200).lean();
      filter.$or = [
        { student: { $in: matchingStudents.map(item => item._id) } },
        { registrationNumber: { $regex: studentSearch, $options: 'i' } }
      ];
    }
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(`${from}T00:00:00.000Z`);
      if (to) {
        const end = new Date(`${to}T00:00:00.000Z`);
        end.setUTCDate(end.getUTCDate() + 1);
        filter.createdAt.$lt = end;
      }
    }
    const [transactions, total] = await Promise.all([
      DemoFeeTransaction.find(filter).populate('student', 'fullName registrationNumber')
        .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      DemoFeeTransaction.countDocuments(filter)
    ]);
    return res.json({ success: true, transactions, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { return next(error); }
});

router.patch('/admin/fees/payments/:id/review', requireAuth, requireRole('admin'), async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid payment record identifier.' });
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Choose Verified or Rejected.' });
  try {
    await initializeAnnualFeeModels();
    // Match the current status in the write so only one reviewer can win.
    const payment = await FeePayment.findOneAndUpdate(
      { _id: req.params.id, paymentMethod: { $ne: 'Demo Card' }, status: 'Pending Verification' },
      { $set: { status: parsed.data.status, verifiedBy: req.user._id, verifiedAt: new Date() } },
      { new: true, runValidators: true }
    );
    if (!payment) return res.status(409).json({ success: false, message: 'Only pending payment receipts can be reviewed.' });
    // The decision is already committed. Notification delivery must not turn
    // that success into an approval error or invite a duplicate review.
    let notificationDelivered = true;
    try {
      await PortalNotification.create({
        recipient: payment.student,
        kind: 'payment',
        title: `Payment ${payment.status.toLowerCase()}`,
        body: `Your payment receipt was ${payment.status.toLowerCase()}.`,
        payment: payment._id
      });
    } catch {
      notificationDelivered = false;
      console.warn('[fees] Payment review notification failed.', { paymentId: String(payment._id) });
    }
    return res.json({
      success: true, message: `Payment receipt ${payment.status.toLowerCase()}.`, payment, notificationDelivered,
      ...(!notificationDelivered ? { warning: 'The payment decision was saved, but the student notification could not be delivered.' } : {})
    });
  } catch (error) { return next(error); }
});

export default router;
