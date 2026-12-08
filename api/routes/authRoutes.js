import express from 'express';
import { register, login, syncFirebaseSession, refreshSession, googleLogin, logout, getMe, updateProfile, verifyEmail, forgotPassword, resetPassword, changePassword, sendOtp, verifyOtp, revokeOtherSessions } from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';

const router = express.Router();

router.post('/register', register);
router.post('/login', login);
router.post('/sync-session', syncFirebaseSession);
router.post('/refresh', refreshSession);
router.post('/google', googleLogin);
router.post('/logout', authenticate, logout);
router.post('/revoke-sessions', authenticate, revokeOtherSessions);
router.post('/send-otp', sendOtp);
router.post('/verify-otp', verifyOtp);
router.get('/me', authenticate, getMe);
router.put('/profile', authenticate, updateProfile);
router.put('/change-password', authenticate, changePassword);
router.post('/verify-email', authenticate, verifyEmail);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

export default router;

