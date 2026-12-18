import { Router } from 'express';
import { getTransactions, createTransaction, deleteTransaction, updateTransaction } from '../controllers/transactionController';
import { authenticate } from '../middlewares/authMiddleware';
import { paymentsLimiter } from '../utils/rateLimit';

const router = Router();

router.use(authenticate);

router.get('/', getTransactions);
router.post('/', paymentsLimiter, createTransaction);
router.put('/:id', updateTransaction);
router.delete('/:id', deleteTransaction);

export default router;
