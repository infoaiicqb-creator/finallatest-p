import db from '../config/db.js';
import { getRazorpayKeyId } from '../config/razorpay.js';

const getGeneralSettings = () => {
  return (
    db.findOne('systemSettings', s => s.id === 'general' || s.key === 'general') ||
    db.findOne('systemSettings', s => Boolean(s.boardName || s.supportEmail || s.ceoName)) ||
    {}
  );
};

export async function getSiteConfig(_req, res) {
  try {
    await db.hydrateCollections([
      'deletedAccounts',
      'systemSettings',
      'certifications',
      'candidates',
      'certificates',
      'examAttempts',
      'examEnrollments',
      'trainingPartners',
      'certification_domains',
    ], { force: true });

    const settings = getGeneralSettings();
    const rateSetting = db.findOne('systemSettings', s => s.id === 'exchangeRate' || s.key === 'exchangeRate');
    const exchangeRate = Number(settings.exchangeRate || rateSetting?.value || 0) || null;

    const deletedAccounts = db.getCollection('deletedAccounts') || [];
    const deletedUids = new Set(deletedAccounts.map(d => String(d?.uid || d?.id || '')).filter(Boolean));
    const certs = db.find('certifications', c => !c.isDeleted && (!c.status || c.status === 'Active'));
    const domains = db.getCollection('certification_domains');
    const candidates = (db.getCollection('candidates') || []).filter(
      c => c && !deletedUids.has(String(c.uid || c.id || '')) && String(c.status || '').toLowerCase() !== 'deleted'
    );
    const certificates = db.getCollection('certificates');
    const attempts = db.getCollection('examAttempts');
    const enrollments = db.getCollection('examEnrollments');
    const partners = db.find('trainingPartners', p => !p.status || p.status === 'Active' || p.status === 'Verified');

    const countrySet = new Set(
      [...candidates.map(c => c.country), ...partners.map(p => p.country)]
        .map(v => String(v || '').trim())
        .filter(Boolean)
    );

    const passedAttempts = attempts.filter(a => a.passed === true || a.status === 'Completed' || a.examStatus === 'COMPLETED');
    const completedEnrollments = enrollments.filter(e => String(e.examStatus || '').toUpperCase() === 'COMPLETED');
    const realExamsCount = Math.max(attempts.length, completedEnrollments.length);

    res.json({
      success: true,
      company: {
        boardName: settings.boardName || 'AIICQB International Certification & Qualification Board',
        supportEmail: settings.supportEmail || 'support@aiicqb.org',
        verificationEmail: settings.verificationEmail || 'verification@aiicqb.org',
        supportPhone: settings.supportPhone || '',
        supportWhatsApp: settings.supportWhatsApp || '',
        officeAddress: settings.officeAddress || '',
        gstin: settings.gstin || '',
        ceoName: settings.ceoName || '',
        directorName: settings.directorName || '',
        certificatePrefix: settings.certificatePrefix || 'AIICQB',
        portalVersion: settings.portalVersion || '2026.1.0-PROD',
        exchangeRate,
        razorpayKeyId: getRazorpayKeyId() || '',
      },
      stats: {
        certifiedProfessionals: certificates.length + Number(settings.baseProfessionalsCount || 0),
        registeredCandidates: candidates.length,
        countriesCount: Math.max(countrySet.size, Number(settings.baseCountriesCount || 0)),
        activeCertifications: Math.max(certs.length, Number(settings.baseCertificationsCount || 0)),
        activeDomains: domains.length,
        examsDelivered: realExamsCount + Number(settings.baseExamsCount || 0),
        passedExamsCount: Math.max(passedAttempts.length, completedEnrollments.length),
        activePartners: partners.length,
        satisfactionRate: Number(settings.satisfactionRate || 0),
      },
    });
  } catch (err) {
    console.error('[Content] getSiteConfig error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load site configuration from database.' });
  }
}

export async function getPricingPlans(_req, res) {
  try {
    await db.hydrateCollections(['pricingPlans', 'systemSettings'], { force: true });
    const plans = db
      .find('pricingPlans', p => !p.status || p.status === 'Active')
      .sort((a, b) => Number(a.sortOrder ?? 99) - Number(b.sortOrder ?? 99));
    res.json({ success: true, plans });
  } catch (err) {
    console.error('[Content] getPricingPlans error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load pricing plans.' });
  }
}

export async function getCareers(_req, res) {
  try {
    await db.hydrateCollection('careers', { force: true });
    const jobs = db
      .find('careers', j => !j.status || j.status === 'Active' || j.status === 'Open')
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    res.json({ success: true, jobs });
  } catch (err) {
    console.error('[Content] getCareers error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load career openings.' });
  }
}

export async function applyCareer(req, res) {
  try {
    const { jobId, jobTitle, fullName, email, phone, portfolioUrl, coverNote } = req.body || {};
    if (!fullName || !email || (!jobId && !jobTitle)) {
      return res.status(400).json({ success: false, message: 'Full name, email, and role selection are required.' });
    }
    const application = db.addDoc('careerApplications', {
      id: `career_app_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      jobId: jobId || '',
      jobTitle: jobTitle || '',
      fullName: String(fullName).trim(),
      email: String(email).trim().toLowerCase(),
      phone: String(phone || '').trim(),
      portfolioUrl: String(portfolioUrl || '').trim(),
      coverNote: String(coverNote || '').trim(),
      status: 'Submitted',
      appliedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();
    res.status(201).json({ success: true, application, message: 'Application submitted successfully.' });
  } catch (err) {
    console.error('[Content] applyCareer error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to save career application.' });
  }
}

export async function getEvents(_req, res) {
  try {
    await db.hydrateCollection('events', { force: true });
    const events = db
      .find('events', e => !e.status || e.status === 'Active' || e.status === 'Upcoming')
      .sort((a, b) => Number(a.sortOrder ?? 99) - Number(b.sortOrder ?? 99));
    res.json({ success: true, events });
  } catch (err) {
    console.error('[Content] getEvents error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load events.' });
  }
}

export async function registerEvent(req, res) {
  try {
    const { eventId, eventTitle, fullName, email, organization } = req.body || {};
    if (!fullName || !email || (!eventId && !eventTitle)) {
      return res.status(400).json({ success: false, message: 'Full name, email, and event selection are required.' });
    }
    const registration = db.addDoc('eventRegistrations', {
      id: `evt_reg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      eventId: eventId || '',
      eventTitle: eventTitle || '',
      fullName: String(fullName).trim(),
      email: String(email).trim().toLowerCase(),
      organization: String(organization || '').trim(),
      status: 'Registered',
      registeredAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();
    res.status(201).json({ success: true, registration, message: 'Successfully registered for the event.' });
  } catch (err) {
    console.error('[Content] registerEvent error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to register for event.' });
  }
}

export async function getBlogPosts(_req, res) {
  try {
    await db.hydrateCollection('blogPosts', { force: true });
    const posts = db
      .find('blogPosts', p => !p.status || p.status === 'Published' || p.status === 'Active')
      .sort((a, b) => Number(a.sortOrder ?? 99) - Number(b.sortOrder ?? 99));
    res.json({ success: true, posts });
  } catch (err) {
    console.error('[Content] getBlogPosts error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load blog posts.' });
  }
}

export async function getResources(_req, res) {
  try {
    await db.hydrateCollection('resources', { force: true });
    const resources = db
      .find('resources', r => !r.status || r.status === 'Active')
      .sort((a, b) => Number(a.sortOrder ?? 99) - Number(b.sortOrder ?? 99));
    res.json({ success: true, resources });
  } catch (err) {
    console.error('[Content] getResources error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load resources.' });
  }
}

export async function getFaqs(_req, res) {
  try {
    await db.hydrateCollection('faqs', { force: true });
    const faqs = db
      .find('faqs', f => !f.status || f.status === 'Active')
      .sort((a, b) => Number(a.sortOrder ?? 99) - Number(b.sortOrder ?? 99));
    res.json({ success: true, faqs });
  } catch (err) {
    console.error('[Content] getFaqs error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load FAQs.' });
  }
}

export async function getPublicPartners(_req, res) {
  try {
    await db.hydrateCollection('trainingPartners', { force: true });
    const partners = db
      .find('trainingPartners', p => !p.status || p.status === 'Active' || p.status === 'Verified')
      .map(p => ({
        id: p.id,
        name: p.name || p.companyName || p.organizationName,
        companyName: p.companyName || p.name,
        category: p.category || p.type || 'Authorized Partner',
        country: p.country || 'Global',
        website: p.website || '',
        logoUrl: p.logoUrl || '',
        tier: p.tier || 'Authorized Partner',
      }));
    res.json({ success: true, partners });
  } catch (err) {
    console.error('[Content] getPublicPartners error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load training partners.' });
  }
}

export async function applyPartner(req, res) {
  try {
    const { organizationName, contactName, email, country, phone, message } = req.body || {};
    if (!organizationName || !contactName || !email) {
      return res.status(400).json({ success: false, message: 'Organization name, contact person, and email are required.' });
    }
    const inquiry = db.addDoc('partnerInquiries', {
      id: `partner_inq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      organizationName: String(organizationName).trim(),
      contactName: String(contactName).trim(),
      email: String(email).trim().toLowerCase(),
      country: String(country || '').trim(),
      phone: String(phone || '').trim(),
      message: String(message || '').trim(),
      status: 'Pending Review',
      submittedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();
    res.status(201).json({ success: true, inquiry, message: 'Partner accreditation inquiry submitted.' });
  } catch (err) {
    console.error('[Content] applyPartner error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to submit partner application.' });
  }
}

export async function getPublicLearning(_req, res) {
  try {
    await db.hydrateCollections(['learningMaterials', 'certifications', 'certification_domains'], { force: true });
    const materials = db.find('learningMaterials', m => !m.status || m.status === 'Active' || m.status === 'Published');
    const certifications = db.find('certifications', c => !c.status || c.status === 'Active');
    const domains = db.getCollection('certification_domains');
    res.json({ success: true, materials, certifications, domains });
  } catch (err) {
    console.error('[Content] getPublicLearning error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load learning catalog.' });
  }
}
