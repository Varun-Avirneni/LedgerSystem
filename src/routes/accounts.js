/**
 * Account Management Routes
 * 
 * This module handles all account-related operations:
 * - Create new accounts
 * - List accounts with filtering
 * - Get account details
 * - Calculate account balances with time travel
 * 
 * All routes are protected by API key authentication.
 */

const express = require('express');
const { body, query, param, validationResult } = require('express-validator');
const accountService = require('../services/accountService');
const { PrismaClient } = require('@prisma/client');
const { calculateAccountBalance, getAccountTypeInfo, formatCents } = require('../utils/accounting');

const prisma = new PrismaClient();
const router = express.Router();

// Validation rules for creating accounts
const createAccountValidation = [
  body('code')
    .isString()
    .trim()
    .isLength({ min: 1, max: 10 })
    .matches(/^[A-Z0-9]+$/)
    .withMessage('Account code must be 1-10 uppercase letters and numbers'),
  
  body('name')
    .isString()
    .trim()
    .isLength({ min: 1, max: 100 })
    .withMessage('Account name must be 1-100 characters'),
  
  body('type')
    .isIn(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'])
    .withMessage('Account type must be one of: ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE')
];

// Validation rules for listing accounts
const listAccountsValidation = [
  query('type')
    .optional()
    .isIn(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'])
    .withMessage('Type filter must be one of: ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE'),
  
  query('active')
    .optional()
    .isBoolean()
    .withMessage('Active filter must be true or false'),
  
  query('limit')
    .optional()
    .isInt({ min: 1, max: 1000 })
    .withMessage('Limit must be between 1 and 1000'),
  
  query('offset')
    .optional()
    .isInt({ min: 0 })
    .withMessage('Offset must be 0 or greater')
];

// Validation rules for account balance
const balanceValidation = [
  param('code')
    .isString()
    .trim()
    .isLength({ min: 1, max: 10 })
    .withMessage('Account code is required'),
  
  query('as_of')
    .optional()
    .isISO8601()
    .withMessage('as_of must be a valid ISO8601 date (YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss)')
];

/**
 * POST /accounts
 * Create a new account
 */
router.post('/', createAccountValidation, async (req, res) => {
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

    const account = await accountService.create(req.body);
    const typeInfo = getAccountTypeInfo(account.type);

    res.status(201).json({
      success: true,
      data: {
        ...account,
        typeInfo
      },
      message: `Account '${account.name}' created successfully`
    });

  } catch (error) {
    console.error('Error creating account:', error);

    // Handle unique constraint violation (duplicate account code)
    if (error.code === 'P2002' && error.meta?.target?.includes('code')) {
      return res.status(409).json({
        error: 'Account code already exists',
        message: `An account with code '${req.body.code}' already exists`,
        code: 'DUPLICATE_ACCOUNT_CODE'
      });
    }

    res.status(500).json({
      error: 'Failed to create account',
      message: 'An unexpected error occurred while creating the account',
      code: 'ACCOUNT_CREATION_ERROR'
    });
  }
});

/**
 * GET /accounts
 * List accounts with optional filtering
 */
router.get('/', listAccountsValidation, async (req, res) => {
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

    const { 
      type, 
      active = true, 
      limit = 100, 
      offset = 0 
    } = req.query;

    // Build where clause
    const where = {};
    
    if (type) {
      where.type = type;
    }
    
    if (active !== undefined) {
      where.isActive = active === 'true';
    }

    // Get accounts with pagination
    const [accounts, totalCount] = await Promise.all([
      accountService.list({
        where,
        orderBy: [
          { type: 'asc' },
          { code: 'asc' }
        ],
        take: parseInt(limit),
        skip: parseInt(offset)
      }),
      accountService.count({ where })
    ]);

    // Add type information to each account
    const enhancedAccounts = accounts.map(account => ({
      ...account,
      typeInfo: getAccountTypeInfo(account.type),
      transactionCount: account._count.lines
    }));

    res.json({
      success: true,
      data: enhancedAccounts,
      pagination: {
        total: totalCount,
        limit: parseInt(limit),
        offset: parseInt(offset),
        hasMore: (parseInt(offset) + parseInt(limit)) < totalCount
      },
      filters: {
        type: type || null,
        active: active === 'true'
      }
    });

  } catch (error) {
    console.error('Error listing accounts:', error);

    res.status(500).json({
      error: 'Failed to list accounts',
      message: 'An unexpected error occurred while fetching accounts',
      code: 'ACCOUNT_LIST_ERROR'
    });
  }
});

/**
 * GET /accounts/:code
 * Get account details by code
 */
router.get('/:code', [
  param('code').isString().trim().isLength({ min: 1, max: 10 })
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

    const { code } = req.params;

    const account = await accountService.getByCode(code);

    if (!account) {
      return res.status(404).json({
        error: 'Account not found',
        message: `No account found with code '${code}'`,
        code: 'ACCOUNT_NOT_FOUND'
      });
    }

    // Get recent transactions for this account
    const recentTransactions = await prisma.journalLine.findMany({
      where: { accountId: account.id },
      include: {
        entry: {
          select: {
            id: true,
            date: true,
            narration: true,
            entryNumber: true
          }
        }
      },
      orderBy: {
        createdAt: 'desc'
      },
      take: 10
    });

    res.json({
      success: true,
      data: {
        ...account,
        typeInfo: getAccountTypeInfo(account.type),
        transactionCount: account._count.lines,
        recentTransactions: recentTransactions.map(line => ({
          id: line.id,
          entryId: line.entry.id,
          entryNumber: line.entry.entryNumber,
          date: line.entry.date,
          narration: line.entry.narration,
          debitCents: line.debitCents,
          creditCents: line.creditCents,
          amount: line.debitCents || line.creditCents,
          type: line.debitCents > 0 ? 'DEBIT' : 'CREDIT'
        }))
      }
    });

  } catch (error) {
    console.error('Error getting account details:', error);

    res.status(500).json({
      error: 'Failed to get account details',
      message: 'An unexpected error occurred while fetching account details',
      code: 'ACCOUNT_DETAIL_ERROR'
    });
  }
});

/**
 * GET /accounts/:code/balance
 * Get account balance as of a specific date (defaults to current date)
 */
router.get('/:code/balance', balanceValidation, async (req, res) => {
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

    const { code } = req.params;
    const { as_of } = req.query;

    // Default to current date if not specified
    const asOfDate = as_of ? new Date(as_of) : new Date();
    
    // Validate the date
    if (isNaN(asOfDate.getTime())) {
      return res.status(400).json({
        error: 'Invalid date',
        message: 'The as_of parameter must be a valid date',
        code: 'INVALID_DATE'
      });
    }

    // Find the account
    const account = await prisma.account.findUnique({
      where: { code: code.toUpperCase() }
    });

    if (!account) {
      return res.status(404).json({
        error: 'Account not found',
        message: `No account found with code '${code}'`,
        code: 'ACCOUNT_NOT_FOUND'
      });
    }

    // Calculate balance by aggregating journal lines up to the specified date
    const balanceData = await prisma.journalLine.aggregate({
      where: {
        accountId: account.id,
        entry: {
          date: {
            lte: asOfDate
          }
        }
      },
      _sum: {
        debitCents: true,
        creditCents: true
      },
      _count: {
        id: true
      }
    });

    const totalDebits = balanceData._sum.debitCents || 0;
    const totalCredits = balanceData._sum.creditCents || 0;
    const transactionCount = balanceData._count.id || 0;

    // Calculate balance considering account type
    const rawBalance = totalDebits - totalCredits;
    const normalizedBalance = calculateAccountBalance(totalDebits, totalCredits, account.type);
    const typeInfo = getAccountTypeInfo(account.type);

    // Get the date range for context
    const firstTransaction = await prisma.journalLine.findFirst({
      where: {
        accountId: account.id,
        entry: {
          date: {
            lte: asOfDate
          }
        }
      },
      include: {
        entry: {
          select: {
            date: true
          }
        }
      },
      orderBy: {
        entry: {
          date: 'asc'
        }
      }
    });

    res.json({
      success: true,
      data: {
        accountCode: account.code,
        accountName: account.name,
        accountType: account.type,
        asOfDate: asOfDate.toISOString(),
        
        // Balance information
        balance: {
          rawBalance,              // Simple debits - credits
          normalizedBalance,       // Adjusted for account type normal balance
          isNormalBalance: (normalizedBalance >= 0),
          displayBalance: Math.abs(normalizedBalance),
          balanceType: normalizedBalance >= 0 ? typeInfo.normalBalance : 
                      (typeInfo.normalBalance === 'DEBIT' ? 'CREDIT' : 'DEBIT')
        },
        
        // Component amounts
        amounts: {
          totalDebits,
          totalCredits,
          netAmount: Math.abs(rawBalance)
        },
        
        // Transaction summary
        transactions: {
          count: transactionCount,
          firstTransactionDate: firstTransaction?.entry.date || null,
          periodEnd: asOfDate
        },
        
        // Account type information
        accountTypeInfo: typeInfo
      },
      message: `Balance calculated for account '${account.name}' as of ${asOfDate.toISOString().split('T')[0]}`
    });

  } catch (error) {
    console.error('Error calculating account balance:', error);

    res.status(500).json({
      error: 'Failed to calculate balance',
      message: 'An unexpected error occurred while calculating the account balance',
      code: 'BALANCE_CALCULATION_ERROR'
    });
  }
});

/**
 * PUT /accounts/:code
 * Update an existing account (name and active status only - code and type are immutable)
 */
router.put('/:code', [
  param('code').isString().trim().isLength({ min: 1, max: 10 }),
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }),
  body('isActive').optional().isBoolean()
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

    const { code } = req.params;
    const updates = {};

    if (req.body.name !== undefined) {
      updates.name = req.body.name.trim();
    }
    
    if (req.body.isActive !== undefined) {
      updates.isActive = req.body.isActive;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        error: 'No updates provided',
        message: 'At least one field (name or isActive) must be provided for update',
        code: 'NO_UPDATES'
      });
    }

    const updatedAccount = await prisma.account.update({
      where: { code: code.toUpperCase() },
      data: updates
    });

    console.log(`Account updated: ${code} by API key: ${req.apiKey?.name || 'Unknown'}`);

    res.json({
      success: true,
      data: {
        ...updatedAccount,
        typeInfo: getAccountTypeInfo(updatedAccount.type)
      },
      message: `Account '${updatedAccount.name}' updated successfully`
    });

  } catch (error) {
    console.error('Error updating account:', error);

    if (error.code === 'P2025') {
      return res.status(404).json({
        error: 'Account not found',
        message: `No account found with code '${req.params.code}'`,
        code: 'ACCOUNT_NOT_FOUND'
      });
    }

    res.status(500).json({
      error: 'Failed to update account',
      message: 'An unexpected error occurred while updating the account',
      code: 'ACCOUNT_UPDATE_ERROR'
    });
  }
});

module.exports = router;