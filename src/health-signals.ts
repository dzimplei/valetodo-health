const pharmacy = /\b(?:pharmacy|pharmacies|chemist|boots|mc ?cabes|mc ?cauley|lloydspharmacy|hickey s pharmacy|uniphar)\b/;
const categories = [
  ["dental", "Dental appointment", /\b(?:dentist|dental|orthodontist|orthodontic|endodontist)\b/],
  ["physio", "Physiotherapy appointment", /\b(?:physio|physiotherapy|physiotherapist|physical therapy)\b/],
  ["optical", "Eye care appointment", /\b(?:optician|opticians|optometrist|optometry|eye test|eye clinic|specsavers|vision express)\b/],
  ["gp", "GP appointment", /\b(?:gp|g p|doctor|doctors|general practice|family practice|family doctor)\b/],
  ["hospital", "Hospital appointment", /\b(?:hospital|outpatient|audiology|mri|ct scan|ultrasound|radiology|blood test)\b/],
  ["clinic", "Medical appointment", /\b(?:clinic|health centre|health center|medical|healthcare|consultant appointment|vaccination)\b/],
] as const;

function words(value:string) {
  return value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
}

export function healthcarePayment(merchant:string) {
  const text=words(merchant);
  if (/\b(?:parking|car park|cafe|cafeteria|restaurant|catering|coffee|gift shop|shop fit|health insurance|insurance premium|work boots|hiking boots)\b/.test(text)) return null;
  if (pharmacy.test(text)) return {kind:"pharmacy",quiet:true};
  const category=categories.find(([, , pattern])=>pattern.test(text));
  return category ? {kind:category[0],quiet:false} : null;
}

export function healthcareAppointment(title:string) {
  const text=words(title);
  if (/\b(?:meeting|training|webinar|workshop|lecture|staff rota|shift|parking|cafe|cafeteria|reminder to|to book|to call|opening hours|cancelled|canceled|reschedule|pick up|collect prescription|insurance renewal|file a claim|football|sports clinic|reading clinic|legal clinic|vet|veterinary)\b/.test(text)) return null;
  const category=categories.find(([, , pattern])=>pattern.test(text));
  return category ? {kind:category[0],label:category[1]} : null;
}
