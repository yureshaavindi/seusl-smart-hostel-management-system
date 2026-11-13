import test from 'node:test';
import assert from 'node:assert/strict';
import { annualStudentFee, outstandingBalance, obligationStatus, createAnnualObligation, canAccessPaymentRecord, canChangeFeeSettings } from '../src/paymentPolicy.js';

test('equal annual sharing is LKR 500 across configured room types', () => {
  assert.equal(annualStudentFee(2000, 4), 500);
  assert.equal(annualStudentFee(1000, 2), 500);
  assert.equal(annualStudentFee(500, 1), 500);
});

test('standard capacity fixes the obligation even with vacant beds', () => {
  assert.equal(annualStudentFee(2000, 4), 500); // same for one or four allocated occupants
  assert.equal(annualStudentFee(2000, 4) * 4, 2000);
  assert.equal(annualStudentFee(1000, 2) * 2, 1000);
  assert.equal(annualStudentFee(500, 1) * 1, 500);
  assert.equal(annualStudentFee(1000, 2), 500);
});

test('only verified payments reduce outstanding balance', () => {
  const payments = [
    { obligationId: 'o1', amount: 200, status: 'Pending Verification' },
    { obligationId: 'o1', amount: 100, status: 'Rejected' },
    { obligationId: 'o1', amount: 125, status: 'Verified' }
  ];
  assert.equal(outstandingBalance(500, payments, 'o1'), 375);
  assert.equal(obligationStatus(500, 125, '2027-01-01', '2026-11-04'), 'Partially Paid');
});

test('annual obligations are idempotent per student and academic year', () => {
  const assessment = { id: 'room:2026/2027', roomId: 'R1', academicYear: '2026/2027', annualRoomFee: 2000, standardCapacity: 4 };
  const allocation = { reg: 'SEU/IS/21/ICT/001' };
  const first = createAnnualObligation([], allocation, assessment);
  const second = createAnnualObligation([first.obligation], allocation, assessment);
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.obligation.id, first.obligation.id);
});

test('payment access is limited by role, approval, student identity, and villa', () => {
  assert.equal(canAccessPaymentRecord({ role: 'Student', status: 'Approved', studentId: 's1' }, 's1', 'Villa 1'), true);
  assert.equal(canAccessPaymentRecord({ role: 'Student', status: 'Approved', studentId: 's1' }, 's2', 'Villa 1'), false);
  assert.equal(canAccessPaymentRecord({ role: 'Warden', status: 'Approved', assignedVilla: 'Villa 1' }, 's2', 'Villa 2'), false);
  assert.equal(canAccessPaymentRecord({ role: 'Warden', status: 'Pending Approval', assignedVilla: 'Villa 1' }, 's2', 'Villa 1'), false);
  assert.equal(canAccessPaymentRecord({ role: 'Admin', status: 'Pending Approval' }, 's2', 'Villa 2'), false);
  assert.equal(canAccessPaymentRecord({ role: 'Admin', status: 'Approved' }, 's2', 'Villa 2'), true);
});

test('only administrators can change fee settings', () => {
  assert.equal(canChangeFeeSettings('Admin'), true);
  assert.equal(canChangeFeeSettings('Student'), false);
  assert.equal(canChangeFeeSettings('Warden'), false);
});


test('simulated receipts cannot pay off a real obligation', () => {
  const payments = [
    { obligationId: 'o1', amount: 500, paymentMethod: 'Demo Card', status: 'Verified' },
    { obligationId: 'o1', amount: 500, paymentMethod: 'Demo Card', status: 'Pending Verification' },
    { obligationId: 'o1', amount: 125, paymentMethod: 'Cash', status: 'Verified' },
    { obligationId: 'o2', amount: 500, status: 'Verified' }
  ];
  assert.equal(outstandingBalance(500, payments, 'o1'), 375);
});
