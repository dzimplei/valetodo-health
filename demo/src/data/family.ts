// Synthetic demo family. Every person, provider, membership number and amount is invented.
// Prices are plausible Irish price levels chosen by hand, not sourced averages.
import type { Expense, Household } from '../engine/rules'
import { PLANS } from '../engine/insurers'

const plan = (id: string) => PLANS.find(p => p.id === id)!
const inspire = plan('laya:Inspire'); const fourD = plan('ilh:4D Health 2')

export const FAMILY_HH: Household = {
  people: [
    { id: 'sarah', name: 'Sarah Murphy', note: 'Parent, runs the family admin', taxStatus: 'PAYE', taxPaid: 14500, marginal: 0.4, dps: true, dpsGroup: 'murphy' },
    { id: 'david', name: 'David Murphy', note: 'Parent', taxStatus: 'PAYE', taxPaid: 9800, marginal: 0.4, dps: true, dpsGroup: 'murphy' },
    { id: 'emma', name: 'Emma Murphy', note: 'Age 7', child: true, taxStatus: 'none', taxPaid: 0, marginal: 0.2, dps: true, dpsGroup: 'murphy' },
    { id: 'jack', name: 'Jack Murphy', note: 'Age 5, asthma', child: true, taxStatus: 'none', taxPaid: 0, marginal: 0.2, dps: true, dpsGroup: 'murphy' },
    { id: 'lily', name: 'Lily Murphy', note: 'Age 3, speech and language support', child: true, taxStatus: 'none', taxPaid: 0, marginal: 0.2, dps: true, dpsGroup: 'murphy' },
    { id: 'nora', name: 'Nora Kelly', note: "Sarah's mother, 78, State pension", taxStatus: 'none', taxPaid: 0, marginal: 0.2, dps: true, dpsGroup: 'nora' },
  ],
  policies: [
    { id: 'fam', insurerId: 'laya', planId: inspire.id, planName: inspire.name, memberNo: 'LAYA-DEMO-48213', renewal: '2027-01-01', memberIds: ['sarah', 'david', 'emma', 'jack', 'lily'], premium: inspire.price, benefits: inspire.benefits! },
    { id: 'nora', insurerId: 'ilh', planId: fourD.id, planName: fourD.name, memberNo: 'ILH-DEMO-77120', renewal: '2026-12-28', memberIds: ['nora'], premium: fourD.price, benefits: fourD.benefits! },
  ],
}

type Src = Expense['source']
const mk = (id: string, date: string, provider: string, category: string, amount: number, patientId: string, payerId: string, source: Src, evidence?: boolean): Expense =>
  ({ id, date, provider, category, amount, patientId, payerId, source, evidence })
const series = (prefix: string, dates: string[], provider: string, category: string, amount: number, patientId: string, payerId: string, source: Src, evidence?: boolean) =>
  dates.map((d, i) => mk(`${prefix}${i}`, `2026-${d}`, provider, category, amount, patientId, payerId, source, evidence))
const M = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11']

/** Found in Sarah's inbox: e-invoices and card receipts. */
export const FAMILY_EMAIL: Expense[] = [
  ...series('e-slt', ['02-04', '02-18', '03-04', '03-18', '04-15', '04-29', '05-13', '05-27', '06-10', '09-09', '09-23', '10-07', '10-21', '11-04'], 'Little Voices Speech and Language Therapy', 'child_therapy', 85, 'lily', 'sarah', 'email'),
  mk('e-edpsy', '2026-05-20', 'Dr A. Whelan, Educational Psychologist (assessment)', 'child_therapy', 780, 'lily', 'sarah', 'email'),
  ...series('e-jc', ['01-22', '06-11', '10-15'], 'Dr P. Nolan, Paediatric Respiratory Consultant', 'consultant', 190, 'jack', 'sarah', 'email'),
  ...series('e-ec', ['03-12', '08-19'], 'Dr R. Hayes, Consultant Dermatologist', 'consultant', 160, 'emma', 'david', 'email'),
  mk('e-crown', '2026-09-16', 'Riverside Dental (crown)', 'dental_nonroutine', 950, 'sarah', 'sarah', 'email', false),
  mk('e-mri', '2026-07-08', 'Eastpoint Imaging (MRI knee)', 'diagnostic', 290, 'david', 'david', 'email'),
  ...series('e-nc', ['02-10', '05-12', '08-11', '11-10'], 'Dr N. Farrell, Consultant Rheumatologist', 'consultant', 220, 'nora', 'sarah', 'email'),
  mk('e-ha', '2026-06-24', 'Clearsound Audiology (hearing aids)', 'appliance', 3200, 'nora', 'sarah', 'email', true),
  mk('e-bridge', '2026-04-08', 'Riverside Dental (bridgework, Med 2 attached)', 'dental_nonroutine', 1400, 'nora', 'sarah', 'email', true),
  mk('e-22a', '2022-03-22', 'Dr N. Farrell, Consultant Rheumatologist', 'consultant', 200, 'nora', 'sarah', 'email'),
  mk('e-22b', '2022-06-09', 'Eastpoint Imaging (CT scan)', 'diagnostic', 350, 'nora', 'sarah', 'email'),
]

/** Found in the camera roll: photos of paper receipts. The last item is a second photo of the same receipt. */
export const FAMILY_CAMERA: Expense[] = [
  ...series('c-jrx', M.map(m => `${m}-06`), 'Seaview Pharmacy (inhalers)', 'rx', 38, 'jack', 'sarah', 'camera'),
  ...series('c-lrx', ['01-19', '03-19', '05-19', '07-19', '09-19', '11-19'], 'Seaview Pharmacy (prescription)', 'rx', 42, 'lily', 'sarah', 'camera'),
  ...series('c-nrxa', M.slice(0, 4).map(m => `${m}-03`), 'Kellys Pharmacy (monthly prescription, DPS)', 'rx', 80, 'nora', 'nora', 'camera'),
  ...series('c-nrxb', M.slice(4).map(m => `${m}-03`), 'Kellys Pharmacy (monthly prescription, DPS)', 'rx', 80, 'nora', 'sarah', 'camera'),
  ...series('c-sgp', ['02-02', '06-15', '10-27'], 'Harbour Road Medical Practice', 'gp', 65, 'sarah', 'sarah', 'camera'),
  ...series('c-dgp', ['04-21', '09-01'], 'Harbour Road Medical Practice', 'gp', 65, 'david', 'david', 'camera'),
  ...series('c-dph', ['09-10', '09-17', '09-24', '10-01', '10-08', '10-22'], 'Liffey Physiotherapy Clinic', 'physio', 65, 'david', 'david', 'camera', false),
  ...series('c-npod', ['02-17', '04-14', '06-16', '08-18', '10-20'], 'Step Right Podiatry', 'podiatry', 55, 'nora', 'sarah', 'camera', false),
  ...series('c-nph', ['03-05', '03-12', '03-19', '03-26', '04-02', '04-09', '04-16', '04-23'], 'Parkside Physiotherapy', 'physio', 60, 'nora', 'sarah', 'camera', true),
  mk('c-eye', '2026-08-25', 'Bay Opticians (eye test)', 'optical_routine', 35, 'emma', 'sarah', 'camera'),
  mk('c-glasses', '2026-08-25', 'Bay Opticians (glasses)', 'optical_routine', 180, 'emma', 'sarah', 'camera'),
  ...(['emma', 'jack', 'lily'] as const).map((k, i) => mk(`c-dent${i}`, '2026-07-14', 'Riverside Dental (check-up)', 'dental_routine', 50, k, 'david', 'camera')),
  mk('c-ae', '2026-03-29', "Children's Hospital emergency department charge", 'hospital', 100, 'lily', 'sarah', 'camera'),
  mk('c-allergy', '2026-06-11', 'Paediatric allergy testing', 'diagnostic', 120, 'jack', 'sarah', 'camera'),
  mk('c-ccs', '2026-11-12', 'Seaview Pharmacy (pharmacist consultation, Common Conditions Service)', 'ccs', 40, 'sarah', 'sarah', 'camera'),
  mk('c-otc', '2026-11-12', 'Seaview Pharmacy (sun cream, plasters)', 'otc', 23.5, 'sarah', 'sarah', 'camera'),
  mk('c-dup', '2026-10-27', 'Harbour Road Medical Practice', 'gp', 65, 'sarah', 'sarah', 'camera'),
]

export const isDuplicate = (e: Expense, list: Expense[]) => list.some(x => x.id !== e.id && x.provider === e.provider && x.date === e.date && x.amount === e.amount && x.patientId === e.patientId)
const clean = (list: Expense[]) => list.filter((e, i) => !isDuplicate(e, list.slice(0, i)))
export const FAMILY_ALL: Expense[] = clean([...FAMILY_EMAIL, ...FAMILY_CAMERA])

/** Stored readings used when no API key is configured (demo mode), keyed by a word in the file name. */
export const CACHED_EXTRACTION: Record<string, Partial<Expense>> = {
  physio: { provider: 'Liffey Physiotherapy Clinic', date: '2026-11-21', amount: 65, category: 'physio', patientId: 'david', payerId: 'david' },
  gp: { provider: 'Harbour Road Medical Practice', date: '2026-11-09', amount: 65, category: 'gp', patientId: 'sarah', payerId: 'sarah' },
  pharmacy: { provider: 'Kellys Pharmacy (monthly prescription, DPS)', date: '2026-12-03', amount: 80, category: 'rx', patientId: 'nora', payerId: 'sarah' },
}
/** Stand-ins for a new email or photo arriving during the demo. */
export const SIM = {
  email: { provider: 'Little Voices Speech and Language Therapy', amount: 85, category: 'child_therapy', patientId: 'lily', payerId: 'sarah' },
  photo: { provider: 'Dr N. Farrell, Consultant Rheumatologist', amount: 220, category: 'consultant', patientId: 'nora', payerId: 'sarah' },
}
