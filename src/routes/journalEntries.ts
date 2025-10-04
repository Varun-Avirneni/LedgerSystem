import express from 'express';
import { createJournalEntry } from '../controllers/journalEntryController';

const router = express.Router();

router.post('/', async (req, res, next) => {
  try {
    const idempotencyKey = req.headers['idempotency-key'] as string;
    if (!idempotencyKey) {
      return res.status(400).json({
        error: 'ValidationError',
        message: 'Idempotency-Key header is required',
        code: 'MISSING_IDEMPOTENCY_KEY'
      });
    }

    const result = await createJournalEntry(req.body, idempotencyKey);
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});
router

export const journalEntriesRouter = router;
