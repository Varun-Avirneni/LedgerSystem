/**
 * Journal Entry Management Routes
 * 
 * This module handles journal entry operations:
 * - Create new journal entries with full double-entry validation
 * - Fetch journal entries with details
 * - Handle idempotency to prevent duplicate entries
 * - Support entry reversals
 * 
 * This is the core of the double-entry bookkeeping system.
 */

const express = require('express');
const { body, param, query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { validateJournalEntry, validateReversalEntry } = require('../utils/accounting');
const { checkIdempotency, saveIdempotencyKey, validateIdempotencyKey } = require('../utils/idempotency');

const router = express.Router();
const prisma = new PrismaClient();

// Validation rules for creating journal entries
const createJournalEntryValidation = [
  body('date')
    .isISO8601()
    .withMessage('Date must be in ISO8601 format (YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss)'),
  
  body('narration')
    .isString()
    .trim()
    .isLength({ min: 1, max: 500 })
    .withMessage('Narration must be 1-500 characters'),
  
  body('reference')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 100 })
    .withMessage('Reference must not exceed 100 characters'),
  
  body('reverses_entry_id')
    .optional()
    .isUUID()
    .withMessage('reverses_entry_id must be a valid UUID'),
  
  body('lines')
    .isArray({ min: 2 })
    .withMessage('Journal entry must have at least 2 lines'),
  
  body('lines.*.account_code')
    .isString()
    .trim()
    .isLength({ min: 1, max: 10 })
    .withMessage('Each line must have a valid account_code'),
  
  body('lines.*.debit')
    .optional()
    .isInt({ min: 0 })
    .withMessage('Debit amount must be a non-negative integer (cents)'),
  
  body('lines.*.credit')
    .optional()
    .isInt({ min: 0 })
    .withMessage('Credit amount must be a non-negative integer (cents)'),
  
  body('lines.*.description')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 200 })
    .withMessage('Line description must not exceed 200 characters'),
  
  body('lines.*.reference')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 100 })
    .withMessage('Line reference must not exceed 100 characters')
];

// Validation for fetching journal entries
const fetchJournalEntryValidation = [
  param('id')
    .isUUID()
    .withMessage('Journal entry ID must be a valid UUID')
];

// Validation for listing journal entries
const listJournalEntriesValidation = [
  query('from_date')
    .optional()
    .isISO8601()
    .withMessage('from_date must be in ISO8601 format'),
  
  query('to_date')
    .optional()
    .isISO8601()
    .withMessage('to_date must be in ISO8601 format'),
  
  query('account_code')
    .optional()
    .isString()
    .trim()
    .withMessage('account_code must be a string'),
  
  query('limit')
    .optional()
    .isInt({ min: 1, max: 1000 })
    .withMessage('limit must be between 1 and 1000'),
  
  query('offset')
    .optional()
    .isInt({ min: 0 })
    .withMessage('offset must be 0 or greater')
];

/**
 * POST /journal-entries
 * Create a new journal entry with full validation and idempotency support
 */
router.post('/', createJournalEntryValidation, async (req, res) => {
  try {
    // Check for validation errors
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Validation failed',
        details: errors.array(),
        code: 'VALIDATION_ERROR'
      });
    }

    const { date, narration, reference, lines, reverses_entry_id } = req.body;
    const idempotencyKey = req.headers['idempotency-key'];

    // Validate idempotency key format if provided
    if (idempotencyKey) {
      const keyValidation = validateIdempotencyKey(idempotencyKey);
      if (!keyValidation.isValid) {
        return res.status(400).json({
          error: 'Invalid idempotency key',
          message: keyValidation.error,
          code: 'INVALID_IDEMPOTENCY_KEY'
        });
      }
    }

    // Check idempotency - return existing entry if duplicate request
    if (idempotencyKey) {
      const existingEntry = await checkIdempotency(idempotencyKey, req.body);
      if (existingEntry) {
        console.log(`Duplicate request detected for idempotency key: ${idempotencyKey}`);
        return res.status(200).json({
          success: true,
          data: existingEntry,
          message: 'Journal entry already exists (duplicate request)',
          isDuplicate: true
        });
      }
    }

    // Prepare lines with proper field names for validation
    const validationLines = lines.map(line => ({
      account_code: line.account_code,
      debitCents: line.debit || 0,
      creditCents: line.credit || 0,
      description: line.description,
      reference: line.reference
    }));

    // Validate journal entry business rules
    const validation = validateJournalEntry({
      date,
      narration,
      lines: validationLines
    });

    if (!validation.isValid) {
      return res.status(400).json({
        error: 'Journal entry validation failed',
        details: validation.errors,
        code: 'BUSINESS_RULE_VIOLATION'
      });
    }

    // If this is a reversal, validate against original entry
    if (reverses_entry_id) {
      const originalEntry = await prisma.journalEntry.findUnique({
        where: { id: reverses_entry_id },
        include: {
          lines: {
            include: { account: true },
            orderBy: { lineIndex: 'asc' }
          }
        }
      });

      if (!originalEntry) {
        return res.status(404).json({
          error: 'Original entry not found',
          message: `No journal entry found with ID '${reverses_entry_id}'`,
          code: 'ORIGINAL_ENTRY_NOT_FOUND'
        });
      }

      if (originalEntry.isReversed) {
        return res.status(400).json({
          error: 'Entry already reversed',
          message: 'The original entry has already been reversed',
          code: 'ALREADY_REVERSED'
        });
      }

      // Validate reversal logic
      const reversalValidation = validateReversalEntry(
        { lines: originalEntry.lines.map(l => ({ account_code: l.account.code, debitCents: l.debitCents, creditCents: l.creditCents })) },
        { lines: validationLines }
      );

      if (!reversalValidation.isValid) {
        return res.status(400).json({
          error: 'Invalid reversal entry',
          details: reversalValidation.errors,
          code: 'INVALID_REVERSAL'
        });
      }
    }

    // Verify all account codes exist
    const accountCodes = [...new Set(lines.map(line => line.account_code.toUpperCase()))];
    const existingAccounts = await prisma.account.findMany({
      where: {
        code: { in: accountCodes },
        isActive: true
      }
    });

    if (existingAccounts.length !== accountCodes.length) {
      const foundCodes = existingAccounts.map(acc => acc.code);
      const missingCodes = accountCodes.filter(code => !foundCodes.includes(code));
      
      return res.status(400).json({
        error: 'Invalid account codes',
        message: `The following account codes were not found or are inactive: ${missingCodes.join(', ')}`,
        details: { missingCodes },
        code: 'ACCOUNTS_NOT_FOUND'
      });
    }

    // Create account code to ID mapping
    const accountMap = {};
    existingAccounts.forEach(account => {
      accountMap[account.code] = account.id;
    });

    // Use database transaction to ensure atomicity
    const result = await prisma.$transaction(async (tx) => {
      // Generate entry number (simple incrementing number)
      const entryCount = await tx.journalEntry.count();
      const entryNumber = `JE-${String(entryCount + 1).padStart(6, '0')}`;

      // Create the journal entry
      const journalEntry = await tx.journalEntry.create({
        data: {
          entryNumber,
          date: new Date(date),
          narration: narration.trim(),
          reference: reference?.trim() || null,
          reversesEntryId: reverses_entry_id || null,
          postedBy: req.apiKey?.name || 'API',
          lines: {
            create: lines.map((line, index) => ({
              accountId: accountMap[line.account_code.toUpperCase()],
              debitCents: line.debit || 0,
              creditCents: line.credit || 0,
              lineIndex: index,
              description: line.description?.trim() || null,
              reference: line.reference?.trim() || null
            }))
          }
        },
        include: {
          lines: {
            include: {
              account: {
                select: { code: true, name: true, type: true }
              }
            },
            orderBy: { lineIndex: 'asc' }
          }
        }
      });

      // If this is a reversal, mark the original entry as reversed
      if (reverses_entry_id) {
        await tx.journalEntry.update({
          where: { id: reverses_entry_id },
          data: {
            isReversed: true,
            reversedAt: new Date()
          }
        });
      }

      return journalEntry;
    });

    // Save idempotency key after successful creation
    if (idempotencyKey) {
      try {
        await saveIdempotencyKey(idempotencyKey, req.body, result.id, result);
      } catch (idempotencyError) {
        console.error('Failed to save idempotency key:', idempotencyError);
        // Don't fail the request, but log the issue
      }
    }

    // Log successful creation
    console.log(`Journal entry created: ${result.entryNumber} by API key: ${req.apiKey?.name || 'Unknown'}`);

    // Format response
    const responseData = {
      ...result,
      totalDebits: validation.summary.totalDebits,
      totalCredits: validation.summary.totalCredits,
      isBalanced: validation.summary.isBalanced,
      lines: result.lines.map(line => ({
        id: line.id,
        accountCode: line.account.code,
        accountName: line.account.name,
        accountType: line.account.type,
        debitCents: line.debitCents,
        creditCents: line.creditCents,
        amount: line.debitCents || line.creditCents,
        type: line.debitCents > 0 ? 'DEBIT' : 'CREDIT',
        description: line.description,
        reference: line.reference,
        lineIndex: line.lineIndex
      }))
    };

    res.status(201).json({
      success: true,
      data: responseData,
      message: `Journal entry ${result.entryNumber} created successfully`
    });

  } catch (error) {
    console.error('Error creating journal entry:', error);

    // Handle idempotency key conflicts
    if (error.message && error.message.includes('already used with a different request body')) {
      return res.status(409).json({
        error: 'Idempotency key conflict',
        message: error.message,
        code: 'IDEMPOTENCY_CONFLICT'
      });
    }

    res.status(500).json({
      error: 'Failed to create journal entry',
      message: 'An unexpected error occurred while creating the journal entry',
      code: 'JOURNAL_ENTRY_CREATION_ERROR'
    });
  }
});

/**
 * GET /journal-entries/:id
 * Fetch a specific journal entry by ID
 */
router.get('/:id', fetchJournalEntryValidation, async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Validation failed',
        details: errors.array(),
        code: 'VALIDATION_ERROR'
      });
    }

    const { id } = req.params;

    const journalEntry = await prisma.journalEntry.findUnique({
      where: { id },
      include: {
        lines: {
          include: {
            account: {
              select: { code: true, name: true, type: true }
            }
          },
          orderBy: { lineIndex: 'asc' }
        },
        reversedEntry: {
          select: { id: true, entryNumber: true, date: true, narration: true }
        },
        reversalEntries: {
          select: { id: true, entryNumber: true, date: true, narration: true, reversalReason: true }
        }
      }
    });

    if (!journalEntry) {
      return res.status(404).json({
        error: 'Journal entry not found',
        message: `No journal entry found with ID '${id}'`,
        code: 'JOURNAL_ENTRY_NOT_FOUND'
      });
    }

    // Calculate totals
    const totalDebits = journalEntry.lines.reduce((sum, line) => sum + line.debitCents, 0);
    const totalCredits = journalEntry.lines.reduce((sum, line) => sum + line.creditCents, 0);

    // Format response
    const responseData = {
      ...journalEntry,
      totalDebits,
      totalCredits,
      isBalanced: totalDebits === totalCredits,
      lines: journalEntry.lines.map(line => ({
        id: line.id,
        accountCode: line.account.code,
        accountName: line.account.name,
        accountType: line.account.type,
        debitCents: line.debitCents,
        creditCents: line.creditCents,
        amount: line.debitCents || line.creditCents,
        type: line.debitCents > 0 ? 'DEBIT' : 'CREDIT',
        description: line.description,
        reference: line.reference,
        lineIndex: line.lineIndex
      }))
    };

    res.json({
      success: true,
      data: responseData
    });

  } catch (error) {
    console.error('Error fetching journal entry:', error);

    res.status(500).json({
      error: 'Failed to fetch journal entry',
      message: 'An unexpected error occurred while fetching the journal entry',
      code: 'JOURNAL_ENTRY_FETCH_ERROR'
    });
  }
});

/**
 * GET /journal-entries
 * List journal entries with optional filtering
 */
router.get('/', listJournalEntriesValidation, async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Validation failed',
        details: errors.array(),
        code: 'VALIDATION_ERROR'
      });
    }

    const {
      from_date,
      to_date,
      account_code,
      limit = 50,
      offset = 0
    } = req.query;

    // Build where clause
    const where = {};

    if (from_date || to_date) {
      where.date = {};
      if (from_date) where.date.gte = new Date(from_date);
      if (to_date) where.date.lte = new Date(to_date);
    }

    if (account_code) {
      where.lines = {
        some: {
          account: {
            code: account_code.toUpperCase()
          }
        }
      };
    }

    // Get entries with pagination
    const [entries, totalCount] = await Promise.all([
      prisma.journalEntry.findMany({
        where,
        include: {
          lines: {
            include: {
              account: {
                select: { code: true, name: true, type: true }
              }
            },
            orderBy: { lineIndex: 'asc' }
          },
          _count: {
            select: { lines: true }
          }
        },
        orderBy: [
          { date: 'desc' },
          { createdAt: 'desc' }
        ],
        take: parseInt(limit),
        skip: parseInt(offset)
      }),
      prisma.journalEntry.count({ where })
    ]);

    // Format entries for response
    const formattedEntries = entries.map(entry => {
      const totalDebits = entry.lines.reduce((sum, line) => sum + line.debitCents, 0);
      const totalCredits = entry.lines.reduce((sum, line) => sum + line.creditCents, 0);

      return {
        id: entry.id,
        entryNumber: entry.entryNumber,
        date: entry.date,
        narration: entry.narration,
        reference: entry.reference,
        isReversed: entry.isReversed,
        reversesEntryId: entry.reversesEntryId,
        postedAt: entry.postedAt,
        postedBy: entry.postedBy,
        totalDebits,
        totalCredits,
        isBalanced: totalDebits === totalCredits,
        lineCount: entry._count.lines,
        lines: entry.lines.map(line => ({
          id: line.id,
          accountCode: line.account.code,
          accountName: line.account.name,
          accountType: line.account.type,
          debitCents: line.debitCents,
          creditCents: line.creditCents,
          amount: line.debitCents || line.creditCents,
          type: line.debitCents > 0 ? 'DEBIT' : 'CREDIT',
          description: line.description,
          reference: line.reference
        }))
      };
    });

    res.json({
      success: true,
      data: formattedEntries,
      pagination: {
        total: totalCount,
        limit: parseInt(limit),
        offset: parseInt(offset),
        hasMore: (parseInt(offset) + parseInt(limit)) < totalCount
      },
      filters: {
        fromDate: from_date || null,
        toDate: to_date || null,
        accountCode: account_code || null
      }
    });

  } catch (error) {
    console.error('Error listing journal entries:', error);

    res.status(500).json({
      error: 'Failed to list journal entries',
      message: 'An unexpected error occurred while fetching journal entries',
      code: 'JOURNAL_ENTRIES_LIST_ERROR'
    });
  }
});

/**
 * POST /journal-entries/:id/reverse
 * Create a reversal entry for an existing journal entry
 */
router.post('/:id/reverse', [
  param('id').isUUID().withMessage('Journal entry ID must be a valid UUID'),
  body('reason').isString().trim().isLength({ min: 1, max: 200 })
    .withMessage('Reversal reason is required and must be 1-200 characters'),
  body('date').optional().isISO8601()
    .withMessage('Reversal date must be in ISO8601 format')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Validation failed',
        details: errors.array(),
        code: 'VALIDATION_ERROR'
      });
    }

    const { id } = req.params;
    const { reason, date } = req.body;
    const reversalDate = date ? new Date(date) : new Date();

    // Get the original entry
    const originalEntry = await prisma.journalEntry.findUnique({
      where: { id },
      include: {
        lines: {
          include: {
            account: true
          },
          orderBy: { lineIndex: 'asc' }
        }
      }
    });

    if (!originalEntry) {
      return res.status(404).json({
        error: 'Journal entry not found',
        message: `No journal entry found with ID '${id}'`,
        code: 'JOURNAL_ENTRY_NOT_FOUND'
      });
    }

    if (originalEntry.isReversed) {
      return res.status(400).json({
        error: 'Entry already reversed',
        message: 'This journal entry has already been reversed',
        code: 'ALREADY_REVERSED'
      });
    }

    // Create reversal entry
    const result = await prisma.$transaction(async (tx) => {
      // Generate entry number for reversal
      const entryCount = await tx.journalEntry.count();
      const entryNumber = `REV-${String(entryCount + 1).padStart(6, '0')}`;

      // Create the reversal entry with flipped debits/credits
      const reversalEntry = await tx.journalEntry.create({
        data: {
          entryNumber,
          date: reversalDate,
          narration: `REVERSAL: ${originalEntry.narration}`,
          reference: originalEntry.reference,
          reversesEntryId: originalEntry.id,
          reversalReason: reason.trim(),
          postedBy: req.apiKey?.name || 'API',
          lines: {
            create: originalEntry.lines.map((line, index) => ({
              accountId: line.accountId,
              // Flip debit and credit amounts
              debitCents: line.creditCents,
              creditCents: line.debitCents,
              lineIndex: index,
              description: `Reversal of ${line.description || 'original entry'}`,
              reference: line.reference
            }))
          }
        },
        include: {
          lines: {
            include: {
              account: {
                select: { code: true, name: true, type: true }
              }
            },
            orderBy: { lineIndex: 'asc' }
          }
        }
      });

      // Mark original entry as reversed
      await tx.journalEntry.update({
        where: { id: originalEntry.id },
        data: {
          isReversed: true,
          reversedAt: new Date(),
          reversalReason: reason.trim()
        }
      });

      return reversalEntry;
    });

    console.log(`Journal entry ${originalEntry.entryNumber} reversed as ${result.entryNumber} by API key: ${req.apiKey?.name || 'Unknown'}`);

    // Format response
    const totalDebits = result.lines.reduce((sum, line) => sum + line.debitCents, 0);
    const totalCredits = result.lines.reduce((sum, line) => sum + line.creditCents, 0);

    const responseData = {
      ...result,
      totalDebits,
      totalCredits,
      isBalanced: totalDebits === totalCredits,
      originalEntryId: originalEntry.id,
      originalEntryNumber: originalEntry.entryNumber,
      lines: result.lines.map(line => ({
        id: line.id,
        accountCode: line.account.code,
        accountName: line.account.name,
        accountType: line.account.type,
        debitCents: line.debitCents,
        creditCents: line.creditCents,
        amount: line.debitCents || line.creditCents,
        type: line.debitCents > 0 ? 'DEBIT' : 'CREDIT',
        description: line.description,
        reference: line.reference,
        lineIndex: line.lineIndex
      }))
    };

    res.status(201).json({
      success: true,
      data: responseData,
      message: `Reversal entry ${result.entryNumber} created successfully`
    });

  } catch (error) {
    console.error('Error creating reversal entry:', error);

    res.status(500).json({
      error: 'Failed to create reversal entry',
      message: 'An unexpected error occurred while creating the reversal entry',
      code: 'REVERSAL_CREATION_ERROR'
    });
  }
});

module.exports = router;