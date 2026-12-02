'use strict';
// Sample data for the demo. Every name, scheme, user and amount here is fictional.
const crypto = require('crypto');
const { append } = require('./ledger');

function hashPassword(password) {
  const salt = 'dhaari-demo-salt-v2';
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

const ORGS = [
  { id: 'org-school', name: 'ZPHS Pedakakani', role: 'School', canAttest: true },
  { id: 'org-training', name: 'Community Skills Network', role: 'Training partner', canAttest: true },
  { id: 'org-employer', name: 'Guntur Digital Services', role: 'Employer', canAttest: true },
  { id: 'org-authority', name: 'Dhaari Demo Foundation', role: 'Scholarship authority', canAttest: false },
  { id: 'org-bank', name: 'Demo Partner Bank', role: 'Bank', canAttest: false }
];

const STUDENTS = [
  {
    id: 'STU-AP-02418', name: 'Lakshmi Devi', age: 16, dob: '2010-04-12', gender: 'Female',
    district: 'Guntur', state: 'Andhra Pradesh', village: 'Pedakakani', classLevel: 10,
    educationLevel: 'Class 10', school: 'ZPHS Pedakakani', annualIncome: 120000, incomeRange: '₹1,00,000 – ₹2,50,000',
    category: 'OBC', marks: 82,
    interests: ['Mobile repair', 'Small business', 'Helping people'],
    skills: ['Phone troubleshooting', 'Bookkeeping', 'Telugu communication'],
    confirmedSkills: [
      { id: 'electronics-repair', label: 'Phone and electronics repair', proficiency: 'Intermediate', confidence: 0.92, evidence: 'Helps neighbours fix phones and chargers', confirmed: true },
      { id: 'bookkeeping', label: 'Bookkeeping', proficiency: 'Intermediate', confidence: 0.89, evidence: 'Keeps daily accounts at family shop', confirmed: true },
      { id: 'communication', label: 'Communication', proficiency: 'Strong', confidence: 0.85, evidence: 'Explains schemes and helps people in Telugu', confirmed: true }
    ],
    savedCareers: ['7421', '5221'],
    learningProgress: { '7421': [0] },
    language: 'Telugu', color: 'peach',
    onboardingComplete: true, onboardingStep: 4,
    consent: { dataSharing: true, guardianConsent: true, recordedAt: '2026-10-09T08:15:00.000Z' }
  },
  {
    id: 'STU-AP-02422', name: 'Kavya Reddy', age: 15, dob: '2011-06-18', gender: 'Female',
    district: 'Guntur', state: 'Andhra Pradesh', village: 'Tadikonda', classLevel: 9,
    educationLevel: 'Class 9', school: 'ZPHS Tadikonda', annualIncome: 180000, incomeRange: '₹1,00,000 – ₹2,50,000',
    category: 'General', marks: 74,
    interests: ['Drawing', 'Fashion'], skills: ['Stitching', 'Drawing and design'],
    confirmedSkills: [
      { id: 'stitching', label: 'Stitching and tailoring', proficiency: 'Intermediate', confidence: 0.9, evidence: 'Stitches blouses and school uniforms at home', confirmed: true },
      { id: 'drawing-design', label: 'Drawing and design', proficiency: 'Strong', confidence: 0.88, evidence: 'Draws rangoli and dress patterns', confirmed: true }
    ],
    savedCareers: ['7531'], learningProgress: {},
    language: 'Telugu', color: 'lavender',
    onboardingComplete: true, onboardingStep: 4,
    consent: { dataSharing: true, guardianConsent: true, recordedAt: '2026-10-10T09:00:00.000Z' }
  },
  {
    id: 'STU-AP-02391', name: 'Suresh Kumar', age: 18, dob: '2008-02-05', gender: 'Male',
    district: 'Palnadu', state: 'Andhra Pradesh', village: 'Narasaraopet', classLevel: 11,
    educationLevel: 'Class 11 / Inter', school: 'Govt Junior College Narasaraopet', annualIncome: 90000, incomeRange: 'Below ₹1,00,000',
    category: 'SC', marks: 68,
    interests: ['Electrical work', 'Computers'], skills: ['Fan and switch wiring', 'Computer basics'],
    confirmedSkills: [
      { id: 'electrical-wiring', label: 'Electrical wiring', proficiency: 'Intermediate', confidence: 0.9, evidence: 'Repairs household fans and switches', confirmed: true },
      { id: 'computer-basics', label: 'Computer and internet use', proficiency: 'Beginner', confidence: 0.8, evidence: 'Uses school computer lab and online forms', confirmed: true }
    ],
    savedCareers: ['7411', '7422'], learningProgress: {},
    language: 'Telugu', color: 'mint',
    onboardingComplete: true, onboardingStep: 4,
    consent: { dataSharing: true, guardianConsent: false, recordedAt: '2026-10-11T10:00:00.000Z' }
  },
  {
    id: 'STU-AP-02437', name: 'Anjali Rao', age: 17, dob: '2009-09-21', gender: 'Female',
    district: 'Bapatla', state: 'Andhra Pradesh', village: 'Chirala', classLevel: 10,
    educationLevel: 'Class 10', school: 'ZPHS Chirala', annualIncome: 350000, incomeRange: '₹2,50,000 – ₹5,00,000',
    category: 'OBC', marks: 88,
    interests: ['Teaching', 'Caring for people'], skills: ['Tuition for younger kids', 'First aid'],
    confirmedSkills: [
      { id: 'teaching', label: 'Teaching and explaining', proficiency: 'Strong', confidence: 0.91, evidence: 'Teaches primary school children in the evening', confirmed: true },
      { id: 'caregiving', label: 'Caring for people', proficiency: 'Beginner', confidence: 0.78, evidence: 'Helps grandparents with medicines and first aid', confirmed: true }
    ],
    savedCareers: ['2341', '5311'], learningProgress: {},
    language: 'Telugu', color: 'blue',
    onboardingComplete: true, onboardingStep: 4,
    consent: { dataSharing: true, guardianConsent: true, recordedAt: '2026-10-12T10:30:00.000Z' }
  }
];

const OPPORTUNITIES = [
  {
    id: 'opp-01', title: 'AP Skill Starter Grant', org: 'Dhaari Demo Foundation', type: 'Skill grant',
    amount: 10000, deadline: '2026-12-15', location: 'Andhra Pradesh',
    description: 'A starter grant to help rural learners begin an accredited vocational course.',
    tags: ['Skills', 'Open to all'],
    rules: { minAge: 15, maxAge: 22, maxIncome: 250000, state: 'Andhra Pradesh' },
    requiredDocuments: ['Aadhaar or School ID', 'Income Certificate', 'Bank Passbook (student/joint)'],
    officialUrl: 'https://example.org/demo/ap-skill-starter',
    lastVerified: '2026-11-01',
    isDemo: true
  },
  {
    id: 'opp-02', title: 'Girls in Trades Scholarship', org: 'Dhaari Demo Foundation', type: 'Scholarship',
    amount: 15000, deadline: '2026-11-30', location: 'Andhra Pradesh',
    description: 'Support for young women pursuing a recognised technical or vocational pathway.',
    tags: ['For girls', 'Technical'],
    rules: { minAge: 15, maxAge: 22, maxIncome: 300000, gender: 'Female', state: 'Andhra Pradesh' },
    requiredDocuments: ['Aadhaar or School ID', 'Class 9/10 Marks Memo', 'Income Certificate'],
    officialUrl: 'https://example.org/demo/girls-in-trades',
    lastVerified: '2026-11-05',
    isDemo: true
  },
  {
    id: 'opp-03', title: 'Rural Digital Apprenticeship', org: 'Community Skills Network', type: 'Apprenticeship',
    amount: 12000, deadline: '2027-01-20', location: 'Andhra Pradesh',
    description: 'A paid, mentored introduction to device support and digital services.',
    tags: ['Apprenticeship', 'Digital'],
    rules: { minAge: 16, maxAge: 24, minClass: 10, state: 'Andhra Pradesh' },
    requiredDocuments: ['Class 10 Pass Certificate', 'Aadhaar ID', 'Passport Photo'],
    officialUrl: 'https://example.org/demo/rural-digital-apprenticeship',
    lastVerified: '2026-11-10',
    isDemo: true
  },
  {
    id: 'opp-04', title: 'Young Enterprise Challenge', org: 'District Youth Collective', type: 'Competition',
    amount: 5000, deadline: '2027-02-10', location: 'All India',
    description: 'Build a small business idea with a mentor and pitch for seed support.',
    tags: ['Business', 'Mentorship'],
    rules: { minAge: 18, maxAge: 25, maxIncome: 400000 },
    requiredDocuments: ['Student / Youth ID', '1-page Business Idea Note', 'Income Declaration'],
    officialUrl: 'https://example.org/demo/young-enterprise',
    lastVerified: '2026-11-12',
    isDemo: true
  },
  {
    id: 'opp-05', title: 'SC/OBC Post-Matric Skill Stipend', org: 'State Welfare Demo Cell', type: 'Scholarship',
    amount: 18000, deadline: '2026-12-28', location: 'Andhra Pradesh',
    description: 'Monthly stipend support for SC, ST, and OBC learners entering Class 11 or ITI.',
    tags: ['Scholarship', 'Category'],
    rules: { minAge: 15, maxAge: 24, minClass: 10, maxIncome: 250000, categories: ['SC', 'ST', 'OBC'], state: 'Andhra Pradesh' },
    requiredDocuments: ['Caste Certificate', 'Income Certificate', 'Bonafide School/College Letter'],
    officialUrl: 'https://example.org/demo/post-matric-stipend',
    lastVerified: '2026-11-14',
    isDemo: true
  }
];

const USERS = [
  {
    id: 'USR-STU-001', role: 'student', studentId: 'STU-AP-02418',
    name: 'Lakshmi Devi', mobile: '9876543210', email: 'lakshmi.demo@dhaari.local',
    passwordHash: hashPassword('demo1234'), verified: true, language: 'Telugu',
    createdAt: '2026-10-09T08:15:00.000Z'
  },
  {
    id: 'USR-STU-002', role: 'student', studentId: 'STU-AP-02391',
    name: 'Suresh Kumar', mobile: '9876543211', email: 'suresh.demo@dhaari.local',
    passwordHash: hashPassword('demo1234'), verified: true, language: 'Telugu',
    createdAt: '2026-10-11T10:00:00.000Z'
  },
  {
    id: 'USR-FAC-001', role: 'facilitator', studentId: null,
    name: 'R. Madhavi', mobile: '9876500001', email: 'madhavi.teacher@dhaari.local',
    passwordHash: hashPassword('teacher1234'), verified: true, language: 'Telugu',
    orgId: 'org-school', cluster: 'Guntur Cluster',
    createdAt: '2026-10-01T08:00:00.000Z'
  }
];

function initialStore() {
  const credentials = [
    { id: 'CRED-AP-0001', studentId: 'STU-AP-02418', holder: 'Lakshmi Devi', title: 'Class 10 marks record', issuerOrg: 'org-school', fields: { classLevel: 10, marks: 82, year: 2026 }, issued: '2026-10-12T10:30:00.000Z' }
  ];
  const chain = [];
  append(chain, { type: 'Consent recorded', subject: 'STU-AP-02418', detail: 'Profile shared with Dhaari Demo Foundation', status: 'Recorded', org: 'org-authority', payload: { studentId: 'STU-AP-02418', sharedWith: 'org-authority' }, date: '2026-10-09T08:15:00.000Z' });
  append(chain, { type: 'Credential issued', subject: 'STU-AP-02418', detail: 'Class 10 marks record · issuer: ZPHS Pedakakani', status: 'Verified', org: 'org-school', ref: 'CRED-AP-0001', payload: credentials[0], date: credentials[0].issued });
  return {
    version: 2,
    orgs: structuredClone(ORGS),
    users: structuredClone(USERS),
    students: structuredClone(STUDENTS).map(s => ({ ...s, updatedAt: '2026-10-12T10:30:00.000Z' })),
    opportunities: structuredClone(OPPORTUNITIES),
    claims: [],
    applications: [
      {
        id: 'APP-00001',
        studentId: 'STU-AP-02418',
        opportunityId: 'opp-01',
        opportunityTitle: 'AP Skill Starter Grant',
        status: 'Preparing documents',
        documentsChecked: ['Aadhaar or School ID'],
        notes: 'Collecting income certificate from Village Secretariat.',
        createdAt: '2026-11-10T09:00:00.000Z',
        updatedAt: '2026-11-15T11:30:00.000Z'
      }
    ],
    credentials,
    chain
  };
}

module.exports = { initialStore, hashPassword };
