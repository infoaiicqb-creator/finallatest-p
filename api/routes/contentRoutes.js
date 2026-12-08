import express from 'express';
import {
  getSiteConfig,
  getPricingPlans,
  getCareers,
  applyCareer,
  getEvents,
  registerEvent,
  getBlogPosts,
  getResources,
  getFaqs,
  getPublicPartners,
  applyPartner,
  getPublicLearning,
} from '../controllers/contentController.js';

const router = express.Router();

router.get('/site-config', getSiteConfig);
router.get('/plans', getPricingPlans);
router.get('/careers', getCareers);
router.post('/careers/apply', applyCareer);
router.get('/events', getEvents);
router.post('/events/register', registerEvent);
router.get('/blogs', getBlogPosts);
router.get('/resources', getResources);
router.get('/faqs', getFaqs);
router.get('/partners', getPublicPartners);
router.post('/partners/apply', applyPartner);
router.get('/learning', getPublicLearning);

export default router;
