import MaintenanceComplaint from '../models/MaintenanceComplaint.js';
import { analyzeMaintenanceComplaint, hostelAiConfigured } from './hostelAi.js';

export async function runComplaintAnalysis(scope) {
  if (!hostelAiConfigured()) return null;
  const startedAt = new Date();
  const complaint = await MaintenanceComplaint.findOneAndUpdate({
    ...scope,
    aiOptIn: true,
    aiAnalysis: null,
    $or: [
      { aiAnalysisStartedAt: null },
      { aiAnalysisStartedAt: { $lt: new Date(startedAt.getTime() - 30_000) } }
    ]
  }, { $set: { aiAnalysisStartedAt: startedAt } }, { returnDocument: 'after', timestamps: false })
    .select('subject description +photo');
  if (!complaint) return null;

  let aiAnalysis;
  try {
    const result = await analyzeMaintenanceComplaint(complaint);
    if (result) aiAnalysis = { ...result, generatedAt: new Date() };
  } finally {
    await MaintenanceComplaint.updateOne({ _id: complaint._id, aiAnalysisStartedAt: startedAt }, {
      $unset: { aiAnalysisStartedAt: '' },
      ...(aiAnalysis && { $set: { aiAnalysis } })
    }, { timestamps: false });
  }
  return aiAnalysis;
}
