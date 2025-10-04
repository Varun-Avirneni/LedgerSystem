import { Request, Response, NextFunction } from 'express';
import { PrismaClient } from '@prisma/client';
import crypto from 'crypto';
import { ApiError, ErrorCodes } from '../utils/errors';

const prisma = new PrismaClient();

interface JournalLineRequest {
  account_code: string;
  debit?: number;
  credit?: number;
}

interface CreateJournalEntryRequest {
  date: string;
  narration: string;
  reference?: string;
  lines: JournalLineRequest[];
}

export async function createJournalEntryHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const idempotencyKey = req.headers['idempotency-key'] as string;
    if (!idempotencyKey) {
      throw new ApiError(400, ErrorCodes.VALIDATION_ERROR, 'Idempotency-Key header is required');
    }

    const result = await createJournalEntry(req.body, idempotencyKey);
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

export async function createJournalEntry(
  req: CreateJournalEntryRequest,
  idempotencyKey: string
) {
  // Check idempotency
  const existingKey = await prisma.idempotencyKey.findUnique({
    where: { key: idempotencyKey }
  });

  if (existingKey?.entryId) {
    return { id: existingKey.entryId, status: 'ALREADY_PROCESSED' };
  }

  // Validate entry date
  const entryDate = new Date(req.date);
  if (entryDate > new Date()) {
    throw new Error('Future dated entries are not allowed');
  }

  // Validate balancing
  let totalDebits = 0;
  let totalCredits = 0;
  req.lines.forEach(line => {
    totalDebits += line.debit || 0;
    totalCredits += line.credit || 0;
  });

  if (totalDebits !== totalCredits) {
    throw new Error('Journal entry must be balanced');
  }

  // Create entry
  const entry = await prisma.$transaction(async (tx) => {
    const journalEntry = await tx.journalEntry.create({
      data: {
        date: entryDate,
        narration: req.narration,
        reference: req.reference,
        status: 'POSTED',
        lines: {
          create: req.lines.map((line, index) => ({
            accountId: line.account_code,
            debitCents: line.debit || 0,
            creditCents: line.credit || 0,
            lineIndex: index
          }))
        }
      }
    });

    // Save idempotency key
    await tx.idempotencyKey.create({
      data: {
        key: idempotencyKey,
        requestHash: crypto.createHash('sha256').update(JSON.stringify(req)).digest('hex'),
        entryId: journalEntry.id,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 hours
      }
    });

    return journalEntry;
  });

  return { id: entry.id, status: 'CREATED' };
}