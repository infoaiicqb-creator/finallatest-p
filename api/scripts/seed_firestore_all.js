import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { initFirebase, getFirestore, fetchCollectionFromFirestore, syncCollectionToFirestore } from '../config/firebase.js';
import db, { ALL_DB_COLLECTIONS } from '../config/db.js';

const CMS_SEEDS = {
  pricingPlans: [
    {
      id: 'plan_basic',
      sortOrder: 1,
      name: 'Basic',
      tier: 'BASIC',
      subtitle: 'Single Certification Level Registration',
      priceINR: 1,
      priceUSD: 0.01,
      badge: 'Foundation',
      recommended: false,
      status: 'Active',
      features: [
        'One Single Exam Attempt',
        'Digital Official Certificate upon Pass',
        'Instant Online Verification Badge',
        'Curated Foundation Mock Tests & Syllabi',
        'Official Academic & Competency Transcript',
      ],
    },
    {
      id: 'plan_professional',
      sortOrder: 2,
      name: 'Professional',
      tier: 'PROFESSIONAL',
      subtitle: 'Complete Career Credentials & 1 Retake Buffer',
      priceINR: 1,
      priceUSD: 0.01,
      badge: 'Most Popular',
      recommended: true,
      status: 'Active',
      features: [
        '2 Exam Attempts (Includes 1 Free Retake)',
        'AI Proctored Exam Scheduling Flexibility',
        'Verified Digital Certificate & QR Registry',
        'Role-Based Competency Evaluation Report',
        'Priority Candidate Verification Processing',
        'AI-Graded Portfolio Case Analysis',
      ],
    },
    {
      id: 'plan_advance',
      sortOrder: 3,
      name: 'Advance',
      tier: 'ADVANCE',
      subtitle: 'Full Expert Series, Retakes & Executive Verification',
      priceINR: 1,
      priceUSD: 0.01,
      badge: 'Enterprise Choice',
      recommended: false,
      status: 'Active',
      features: [
        '3 Total Exam Attempts (2 Retake Protection)',
        'All Domain Official Syllabi & Reference Packs',
        'Employer Priority Verification Concierge Service',
        'International Executive Accreditation Title',
        'Hardcopy Gold-Stamped Parchment Dispatch Ready',
        'Lifetime AIICQB Alumni Advisory Council Access',
      ],
    },
  ],
  careers: [
    {
      id: 'job_psychometrician',
      title: 'Senior Examination Psychometrician & Evaluator',
      department: 'Academic & Curriculum Standards',
      location: 'Remote / Berlin, Germany',
      type: 'Full-time',
      experience: '5+ Years',
      status: 'Open',
      summary: 'Design ISO/IEC 17024 compliant item response models and validate global assessment rigor across AI & software engineering tracks.',
    },
    {
      id: 'job_curriculum_ai',
      title: 'Lead Curriculum Designer – AI & Machine Learning',
      department: 'Assessment Engineering',
      location: 'Hybrid / Global',
      type: 'Full-time',
      experience: '4+ Years',
      status: 'Open',
      summary: 'Author industry-aligned syllabi, competency blueprints, and peer-reviewed MCQ banks for Foundation through Expert levels.',
    },
    {
      id: 'job_qe_specialist',
      title: 'Quality Engineering Assessment Specialist',
      department: 'Examination Board',
      location: 'Remote',
      type: 'Full-time / Contract',
      experience: '3+ Years',
      status: 'Open',
      summary: 'Build technical scenario questions for Playwright, Selenium, Java, and modern CI/CD quality engineering credentials.',
    },
    {
      id: 'job_partner_success',
      title: 'Enterprise Partner Success Manager',
      department: 'Global Partnerships',
      location: 'London / Remote',
      type: 'Full-time',
      experience: '3+ Years',
      status: 'Open',
      summary: 'Onboard accredited training providers, universities, and enterprise L&D teams to AIICQB certification programs.',
    },
  ],
  events: [
    {
      id: 'evt_llm_eval_2026',
      sortOrder: 1,
      type: 'Live Technical Webinar',
      title: 'AIICQB 2026 Syllabus Update: Evaluating LLMs & Generative AI Systems',
      date: '15 Nov 2026',
      time: '15:00 CET / 19:30 IST',
      speaker: 'Dr. Elena Rostova, AI Standards Director',
      status: 'Upcoming',
      attendees: '240 Registered',
    },
    {
      id: 'evt_proctoring_2026',
      sortOrder: 2,
      type: 'Panel Discussion',
      title: 'Securing Remote Assessments: Integrity Metrics in AI Proctoring',
      date: '22 Nov 2026',
      time: '14:00 UTC',
      speaker: 'Prof. H. Schmidt, Chief Psychometrician',
      status: 'Upcoming',
      attendees: '185 Registered',
    },
    {
      id: 'evt_partner_summit_2026',
      sortOrder: 3,
      type: 'Partner Summit',
      title: 'Accredited Training Provider Annual Consortium 2026',
      date: '28 Nov 2026',
      time: '10:00 EST',
      speaker: 'AIICQB Executive Board',
      status: 'Upcoming',
      attendees: '95 Institutions',
    },
  ],
  blogPosts: [
    {
      id: 'blog_ai_skills_2026',
      sortOrder: 1,
      category: 'Industry Analysis',
      date: '05 Nov 2026',
      readTime: '6 min read',
      title: 'Top 5 AI Engineering Competencies Hiring Managers Test in 2026',
      excerpt: 'As Generative AI moves from sandbox experiments to core banking and healthcare pipelines, verified technical credentials outweigh casual bootcamps.',
      status: 'Published',
    },
    {
      id: 'blog_playwright_selenium_2026',
      sortOrder: 2,
      category: 'Quality Engineering',
      date: '28 Oct 2026',
      readTime: '8 min read',
      title: 'Playwright vs. Selenium in Enterprise Web Testing Architectures',
      excerpt: 'Evaluating auto-waiting mechanisms, browser context isolation, and parallelization performance benchmarks for certified test leads.',
      status: 'Published',
    },
    {
      id: 'blog_iso_17024_rigor',
      sortOrder: 3,
      category: 'Exam Standards',
      date: '14 Oct 2026',
      readTime: '5 min read',
      title: 'Why Psychometric Rigor & Independent Proctoring Define Credential Value',
      excerpt: 'How ISO/IEC 17024 separation of training and examination ensures employers trust every QR-verifiable AIICQB certificate.',
      status: 'Published',
    },
  ],
  resources: [
    {
      id: 'res_syllabi',
      sortOrder: 1,
      title: 'Official Exam Syllabi',
      description: 'Detailed domain weighting, cognitive level requirements, and topic breakdowns for all AIICQB certifications.',
      countLabel: '16 Guides',
      category: 'PDF Download',
      status: 'Active',
    },
    {
      id: 'res_sample_packs',
      sortOrder: 2,
      title: 'Sample Question Packs',
      description: 'Verified Foundation & Professional mock examination questions with psychometric rationales and answer explanations.',
      countLabel: '450+ Questions',
      category: 'Interactive & PDF',
      status: 'Active',
    },
    {
      id: 'res_candidate_handbook',
      sortOrder: 3,
      title: 'Candidate Exam Handbook',
      description: 'Complete guidelines on AI-proctoring environment setup, ID verification policies, exam rescheduling, and scoring rules.',
      countLabel: 'Complete PDF Pack',
      category: 'Policy Guide',
      status: 'Active',
    },
    {
      id: 'res_whitepapers',
      sortOrder: 4,
      title: 'Technical Whitepapers',
      description: 'Research papers by the AIICQB Standards Committee on LLM testing, test automation ROI, and DevOps reliability.',
      countLabel: '12 Publications',
      category: 'Whitepaper',
      status: 'Active',
    },
    {
      id: 'res_matrix',
      sortOrder: 5,
      title: 'Competency Matrix Templates',
      description: 'Skill mapping spreadsheets and career progression blueprints for HR teams and technical managers.',
      countLabel: '25+ Templates',
      category: 'Resource Kit',
      status: 'Active',
    },
    {
      id: 'res_employer_kit',
      sortOrder: 6,
      title: 'Employer Verification Guide',
      description: 'Guide for talent acquisition and enterprise compliance teams on verifying QR/Hash credentials cleanly.',
      countLabel: 'Verification Kit',
      category: 'Enterprise Guide',
      status: 'Active',
    },
  ],
  faqs: [
    {
      id: 'faq_register',
      sortOrder: 1,
      category: 'Registration',
      q: 'How do I register for an AIICQB certification exam?',
      a: 'Simply browse our Certifications Catalog, choose Foundation, Professional, or Expert level, click Enroll Now, complete the Razorpay checkout, and your exam becomes available immediately inside My Exams.',
      status: 'Active',
    },
    {
      id: 'faq_hardware',
      sortOrder: 2,
      category: 'Examination',
      q: 'What hardware or software is required for online proctored exams?',
      a: 'You need a desktop or laptop computer with a stable internet connection (5+ Mbps), a working webcam, a microphone, and a modern Chromium-based browser.',
      status: 'Active',
    },
    {
      id: 'faq_verify',
      sortOrder: 3,
      category: 'Certification',
      q: 'How do employers verify my AIICQB credential?',
      a: 'Every credential carries a unique Certificate Number and QR Verification Code that can be checked publicly in seconds via the AIICQB Verify Certificate portal.',
      status: 'Active',
    },
    {
      id: 'faq_retake',
      sortOrder: 4,
      category: 'Examination',
      q: 'How do Foundation, Professional, and Expert exam attempts work?',
      a: 'Each certification level is purchased independently. Purchasing one level unlocks that specific level in My Exams while keeping other levels open for separate enrollment.',
      status: 'Active',
    },
    {
      id: 'faq_validity',
      sortOrder: 5,
      category: 'Certification',
      q: 'How long are AIICQB certifications valid?',
      a: 'Foundation, Professional, and Expert credentials remain valid for 3 years (Lifetime on Senior Specialist tracks) unless specified otherwise on your program syllabus.',
      status: 'Active',
    },
    {
      id: 'faq_invoice',
      sortOrder: 6,
      category: 'Account',
      q: 'Can I download an official GST invoice for my exam payment?',
      a: 'Yes! Once payment is verified, an official GST invoice is available for one-click PDF download inside Candidate Portal -> Payments & Invoices.',
      status: 'Active',
    },
  ],
  trainingPartners: [
    { id: 'partner_techcorp', name: 'TechCorp Global', category: 'Enterprise Tech', country: 'USA', tier: 'Global Technology Partner', status: 'Active' },
    { id: 'partner_nordic', name: 'Nordic Digital Institute', category: 'Academic Accreditation', country: 'Sweden', tier: 'Accredited Training Provider', status: 'Active' },
    { id: 'partner_apex', name: 'Apex Quality Labs', category: 'Software QA', country: 'India', tier: 'Authorized Exam Partner', status: 'Active' },
    { id: 'partner_eu_ai', name: 'EuroAI Academy', category: 'AI Research & L&D', country: 'Germany', tier: 'Premier Academic Partner', status: 'Active' },
    { id: 'partner_nexus', name: 'Nexus Cloud Systems', category: 'Cloud & DevOps', country: 'UK', tier: 'Enterprise Partner', status: 'Active' },
    { id: 'partner_veritas', name: 'Veritas Cybersecurity Lab', category: 'Security Assessment', country: 'Singapore', tier: 'Authorized Training Provider', status: 'Active' },
  ],
  announcements: [
    {
      id: 'ann_2026_11',
      title: '2026 Global AI & Software Quality Certification Series Now Live',
      message: 'Foundation, Professional, and Expert independent level-wise certification exams are now open for 24/7 AI-proctored online delivery.',
      audience: 'All Candidates',
      status: 'Active',
      createdAt: new Date().toISOString(),
    },
  ],
  learningMaterials: [
    {
      id: 'lms_st_foundation',
      certificationId: 'cert_aiicqb_st_cp_001',
      title: 'Playwright & Modern Web Testing Study Syllabus',
      category: 'Software Testing',
      format: 'Interactive Module + PDF',
      durationMinutes: 90,
      status: 'Active',
    },
    {
      id: 'lms_wd_foundation',
      certificationId: 'cert_aiicqb_wd_cp_001',
      title: 'Java Full-Stack Engineering Competency Blueprint',
      category: 'Web Development',
      format: 'Architecture Guide + Practice Labs',
      durationMinutes: 120,
      status: 'Active',
    },
  ],
  memberships: [
    { id: 'mem_associate', tier: 'Associate Member', annualFeeUSD: 99, status: 'Active', benefits: ['Community Portal Access', 'Quarterly Standards Digest'] },
    { id: 'mem_fellow', tier: 'Senior Fellow', annualFeeUSD: 249, status: 'Active', benefits: ['Standards Committee Voting', 'Executive Directory Listing'] },
  ],
};

async function runSeed() {
  initFirebase();
  const fsDb = getFirestore();
  if (!fsDb) {
    console.error('Firebase Firestore is not connected! Check FIREBASE_SERVICE_ACCOUNT or .env.');
    process.exit(1);
  }

  console.log('Connected to Firestore. Syncing local datasets and seeding CMS collections if empty...');

  // 1. Ensure general systemSettings has complete company metadata (without overwriting customized values)
  const existingSettings = await fetchCollectionFromFirestore('systemSettings');
  const generalDoc = existingSettings.find(s => s.id === 'general' || s.key === 'general') || db.findOne('systemSettings', s => s.id === 'general');
  const mergedGeneral = {
    id: 'general',
    key: 'general',
    boardName: 'AIICQB International Certification & Qualification Board',
    supportEmail: 'support@aiicqb.org',
    verificationEmail: 'verification@aiicqb.org',
    supportPhone: '+49 30 6543 2100',
    supportWhatsApp: '+49 152 3456 7890',
    officeAddress: 'Alexanderplatz 8, 10178 Berlin, Germany',
    gstin: '27AABCA1234F1Z8',
    portalVersion: '2026.1.0-PROD',
    certificatePrefix: 'AIICQB',
    ceoName: 'Pushpak Wani',
    directorName: 'Dr. Neha Kulkarni',
    exchangeRate: 85,
    baseProfessionalsCount: 150000,
    baseCountriesCount: 40,
    baseCertificationsCount: 75,
    baseExamsCount: 100000,
    satisfactionRate: 99,
    ...generalDoc,
  };
  await syncCollectionToFirestore('systemSettings', [
    mergedGeneral,
    ...existingSettings.filter(s => s.id !== 'general' && s.key !== 'general'),
  ]);
  db.setDoc('systemSettings', 'general', mergedGeneral);

  // 2. Upload all populated local api/data/*.json collections (merging any missing doc IDs into Firestore)
  for (const col of ALL_DB_COLLECTIONS) {
    if (col === 'systemSettings') continue;
    const remote = await fetchCollectionFromFirestore(col);
    const local = db.getCollection(col);
    if (local.length > 0) {
      const remIds = new Set(remote.map(r => String(r.id || r.uid || '')));
      const missing = local.filter(l => !remIds.has(String(l.id || l.uid || l.candidateId || l.certificateNo || '')));
      if (missing.length > 0) {
        const res = await syncCollectionToFirestore(col, missing);
        console.log(`Merged ${res.count} missing local docs from ${col}.json into Firestore (remote had ${remote.length}).`);
      } else {
        console.log(`Firestore collection ${col}: ${remote.length} remote docs (in sync with local).`);
      }
    } else if (remote.length === 0 && CMS_SEEDS[col]) {
      const res = await syncCollectionToFirestore(col, CMS_SEEDS[col]);
      CMS_SEEDS[col].forEach(item => db.hydrateDoc(col, item.id, item));
      console.log(`Seeded ${res.count} CMS docs into Firestore collection ${col}.`);
    } else if (CMS_SEEDS[col] && remote.length > 0) {
      console.log(`Firestore collection ${col} already has ${remote.length} docs (kept intact).`);
    } else {
      console.log(`Firestore collection ${col}: ${remote.length} remote docs.`);
    }
  }

  console.log('Firestore full database sync/seed complete.');
  process.exit(0);
}

runSeed().catch(err => {
  console.error('Seed error:', err);
  process.exit(1);
});
