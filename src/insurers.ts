export const insurers = {
  vhi: { name: "Vhi Healthcare", claims: "https://www1.vhi.ie/claims", portal: "https://app.vhi.ie/myvhi/login?app_type=myvhi" },
  laya: { name: "Laya Healthcare", claims: "https://www.layahealthcare.ie/howtoclaim/", portal: "https://www.layahealthcare.ie/memberlogin/" },
  "irish-life-health": { name: "Irish Life Health", claims: "https://www.irishlifehealth.ie/login", portal: "https://www.irishlifehealth.ie/login" },
  other: { name: "Other insurer", claims: null, portal: null },
} as const;

export const insurerIds = ["vhi", "laya", "irish-life-health", "other"] as const;
export type Insurer = typeof insurerIds[number];
export const treatments=["GP consultation","Consultant consultation","Physiotherapy","Dental","Optical","Diagnostic test","Prescription","Other"] as const;
export const revenuePortal = "https://www.ros.ie/myaccount-web/sign_in.html?execution=e1s1&lang=en";
export const revenueIcon = "/inbox/connector-icons/revenue.png";
