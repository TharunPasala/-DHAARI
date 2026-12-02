'use strict';
// Deterministic rules-as-code eligibility. No AI in this path: same input, same answer, always explainable.

const inr = n => '₹' + Number(n).toLocaleString('en-IN');

function eligible(profile, opp) {
  const r = opp.rules || {};
  const failedReasons = [];
  const missingReasons = [];
  const missingFields = [];
  const passedReasons = [];
  const checked = [];

  const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
  const age = num(profile.age);
  const income = num(profile.annualIncome);
  const cls = num(profile.classLevel);

  const missing = (field, label) => {
    missingFields.push(field);
    missingReasons.push(`Add your ${label} to check this rule`);
  };

  if (r.minAge !== undefined || r.maxAge !== undefined) {
    checked.push('age');
    if (Number.isNaN(age)) missing('age', 'age');
    else {
      let ok = true;
      if (r.minAge !== undefined && age < r.minAge) { failedReasons.push(`Must be at least ${r.minAge} years old`); ok = false; }
      if (r.maxAge !== undefined && age > r.maxAge) { failedReasons.push(`Must be ${r.maxAge} or younger`); ok = false; }
      if (ok) passedReasons.push(`Age ${age} meets the ${r.minAge ?? 0}–${r.maxAge ?? 'any'} requirement`);
    }
  }

  if (r.maxIncome !== undefined) {
    checked.push('household income');
    if (Number.isNaN(income)) missing('annualIncome', 'annual family income');
    else if (income > r.maxIncome) failedReasons.push(`Annual family income must be ${inr(r.maxIncome)} or below`);
    else passedReasons.push(`Family income ${inr(income)} is within ${inr(r.maxIncome)}`);
  }

  if (r.minClass !== undefined) {
    checked.push('completed class');
    if (Number.isNaN(cls)) missing('classLevel', 'completed class');
    else if (cls < r.minClass) failedReasons.push(`Must have completed Class ${r.minClass}`);
    else passedReasons.push(`Class ${cls} meets minimum Class ${r.minClass}`);
  }

  if (r.gender !== undefined) {
    checked.push('gender');
    if (!profile.gender || profile.gender === '') missing('gender', 'gender');
    else if (profile.gender !== r.gender) failedReasons.push(`Eligibility is for ${r.gender.toLowerCase()} students`);
    else passedReasons.push(`Matches ${r.gender.toLowerCase()} eligibility`);
  }

  if (r.state !== undefined) {
    checked.push('residency');
    if (!profile.state) missing('state', 'state');
    else if (profile.state !== r.state) failedReasons.push(`Must be a resident of ${r.state}`);
    else passedReasons.push(`Resident of ${r.state}`);
  }

  if (r.district !== undefined) {
    checked.push('district');
    if (!profile.district) missing('district', 'district');
    else if (profile.district.toLowerCase() !== String(r.district).toLowerCase()) failedReasons.push(`Must be in ${r.district} district`);
    else passedReasons.push(`Located in ${r.district} district`);
  }

  if (Array.isArray(r.categories) && r.categories.length) {
    checked.push('category');
    if (!profile.category || profile.category === 'Prefer not to say') missing('category', 'social category');
    else if (!r.categories.includes(profile.category)) failedReasons.push(`Open to ${r.categories.join(', ')} categories`);
    else passedReasons.push(`Category ${profile.category} is covered`);
  }

  const reasons = [...failedReasons, ...missingReasons];
  const essentialMissing = missingFields.some(f => ['age', 'annualIncome', 'state', 'classLevel'].includes(f));

  let status = 'Eligible';
  if (failedReasons.length > 0) status = 'Not Eligible';
  else if (essentialMissing) status = 'Insufficient Information';
  else if (missingReasons.length > 0) status = 'Potentially Eligible';

  return {
    eligible: status === 'Eligible',
    status,
    statusCode: status.toLowerCase().replaceAll(' ', '_'),
    legacyStatus: status.toLowerCase().replaceAll(' ', '_'),
    reasons,
    failedReasons,
    missingReasons,
    missingFields: [...new Set(missingFields)],
    passedReasons,
    checked: [...new Set(checked)]
  };
}

function eligibleLegacy(profile, opp) {
  const r=eligible(profile,opp);
  return {...r,status:r.statusCode};
}

module.exports = { eligible, eligibleLegacy };
