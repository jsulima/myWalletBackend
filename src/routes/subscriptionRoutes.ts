import { Router } from 'express';
import { getSubscriptions, createSubscription, updateSubscription, deleteSubscription, paySubscription } from '../controllers/subscriptionController';
import { authenticate } from '../middlewares/authMiddleware';
import { paymentsLimiter } from '../utils/rateLimit';

const router = Router();

router.use(authenticate);

router.get('/', getSubscriptions);
router.post('/', createSubscription);
router.put('/:id', updateSubscription);
router.post('/:id/pay', paymentsLimiter, paySubscription);
router.delete('/:id', deleteSubscription);

export default router;
