/**
 * Reports Routes
 * 
 * This module handles financial reporting operations:
 * - Trial balance reports with date filtering
 * - Account activity reports
 * - General ledger reports
 * - Summary statistics
 * 
 * All reports support date ranges and various filtering options.
 */

const express = require('express');
const { query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { calculateAccountBalance, getAccountTypeInfo, formatCents } = require('../utils/accounting');

const router = express.Router();
const prisma = new PrismaClient();

// Validation rules for trial balance
const trialBalanceValidation = [
  query('from')
    .isISO8601()
    .withMessage('from date is required and must be in ISO8601 format'),
  
  query('to')
    .isISO8601()
    .withMessage('to date is required and must be in ISO8601 format'),
  
  query('account_type')
    .optional()
    .isIn(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'])
    .withMessage('account_type must be one of: ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE'),
  
  query('include_zero_balances')
    .optional()
    .isBoolean()
    .withMessage('include_zero_balances must be true or false'),
  
  query('format')
    .optional()
    .isIn(['summary', 'detailed'])
    .withMessage('format must be either summary or detailed')
];

// Validation rules for account activity report
const accountActivityValidation = [
  query('account_code')
    .isString()
    .trim()
    .isLength({ min: 1, max: 10 })
    .withMessage('account_code is required'),
  
  query('from')
    .isISO8601()
    .withMessage('from date is required and must be in ISO8601 format'),
  
  query('to')
    .isISO8601()
    .withMessage('to date is required and must be in ISO8601 format'),
  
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
 * GET /reports/trial-balance
 * Generate a trial balance report for a specified date range
 */
router.get('/trial-balance', trialBalanceValidation, async (req, res) => {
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
      from,
      to,
      account_type,
      include_zero_balances = false,
      format = 'summary'
    } = req.query;

    const fromDate = new Date(from);
    const toDate = new Date(to);

    // Validate date range
    if (fromDate > toDate) {
      return res.status(400).json({
        error: 'Invalid date range',
        message: 'From date must be before or equal to to date',
        code: 'INVALID_DATE_RANGE'
      });
    }

    // Build where clause for accounts
    const accountWhere = {};
    if (account_type) {
      accountWhere.type = account_type;
    }
    accountWhere.isActive = true;

    // Get all relevant accounts
    const accounts = await prisma.account.findMany({
      where: accountWhere,
      orderBy: [
        { type: 'asc' },
        { code: 'asc' }
      ]
    });

    if (accounts.length === 0) {
      return res.json({
        success: true,
        data: {
          from: fromDate.toISOString(),
          to: toDate.toISOString(),
          accounts: [],
          totals: {
            debits: 0,
            credits: 0,
            balanced: true
          },
          summary: {
            totalAccounts: 0,
            accountsWithActivity: 0,
            dateRange: {
              from: fromDate.toISOString().split('T')[0],
              to: toDate.toISOString().split('T')[0],
              days: Math.ceil((toDate - fromDate) / (1000 * 60 * 60 * 24)) + 1
            }
          }
        },
        message: 'No accounts found matching the criteria'
      });
    }

    // Calculate balances for each account within the date range
    const accountBalances = [];
    let grandTotalDebits = 0;
    let grandTotalCredits = 0;
    let accountsWithActivity = 0;

    for (const account of accounts) {
      // Get aggregated amounts for this account within date range
      const balanceData = await prisma.journalLine.aggregate({
        where: {
          accountId: account.id,
          entry: {
            date: {
              gte: fromDate,
              lte: toDate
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

      const debits = balanceData._sum.debitCents || 0;
      const credits = balanceData._sum.creditCents || 0;
      const transactionCount = balanceData._count.id || 0;
      const balance = debits - credits;

      // Calculate normalized balance based on account type
      const normalizedBalance = calculateAccountBalance(debits, credits, account.type);
      const typeInfo = getAccountTypeInfo(account.type);

      // Skip zero balances if not requested
      if (!include_zero_balances && debits === 0 && credits === 0) {
        continue;
      }

      if (transactionCount > 0) {
        accountsWithActivity++;
      }

      const accountData = {
        code: account.code,
        name: account.name,
        type: account.type,
        debits,
        credits,
        balance,
        normalizedBalance,
        isNormalBalance: normalizedBalance >= 0,
        transactionCount,
        typeInfo: format === 'detailed' ? typeInfo : undefined
      };

      // Add detailed information if requested
      if (format === 'detailed') {
        // Get opening balance (before the date range)
        const openingBalanceData = await prisma.journalLine.aggregate({
          where: {
            accountId: account.id,
            entry: {
              date: {
                lt: fromDate
              }
            }
          },
          _sum: {
            debitCents: true,
            creditCents: true
          }
        });

        const openingDebits = openingBalanceData._sum.debitCents || 0;
        const openingCredits = openingBalanceData._sum.creditCents || 0;
        const openingBalance = calculateAccountBalance(openingDebits, openingCredits, account.type);

        // Calculate closing balance
        const closingDebits = openingDebits + debits;
        const closingCredits = openingCredits + credits;
        const closingBalance = calculateAccountBalance(closingDebits, closingCredits, account.type);

        accountData.detailed = {
          openingBalance,
          periodDebits: debits,
          periodCredits: credits,
          closingBalance,
          netChange: closingBalance - openingBalance
        };
      }

      accountBalances.push(accountData);
      grandTotalDebits += debits;
      grandTotalCredits += credits;
    }

    // Sort accounts by type and code
    accountBalances.sort((a, b) => {
      if (a.type !== b.type) {
        const typeOrder = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'];
        return typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type);
      }
      return a.code.localeCompare(b.code);
    });

    // Calculate summary statistics
    const summary = {
      totalAccounts: accountBalances.length,
      accountsWithActivity,
      accountsByType: accountBalances.reduce((acc, account) => {
        acc[account.type] = (acc[account.type] || 0) + 1;
        return acc;
      }, {}),
      dateRange: {
        from: fromDate.toISOString().split('T')[0],
        to: toDate.toISOString().split('T')[0],
        days: Math.ceil((toDate - fromDate) / (1000 * 60 * 60 * 24)) + 1
      }
    };

    const isBalanced = grandTotalDebits === grandTotalCredits;

    // Log report generation
    console.log(`Trial balance generated for ${fromDate.toISOString().split('T')[0]} to ${toDate.toISOString().split('T')[0]} by API key: ${req.apiKey?.name || 'Unknown'}`);

    res.json({
      success: true,
      data: {
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        accounts: accountBalances,
        totals: {
          debits: grandTotalDebits,
          credits: grandTotalCredits,
          balanced: isBalanced,
          difference: grandTotalDebits - grandTotalCredits
        },
        summary,
        filters: {
          accountType: account_type || null,
          includeZeroBalances: include_zero_balances === 'true',
          format
        }
      },
      message: `Trial balance generated for ${summary.dateRange.days} days (${accountBalances.length} accounts)`
    });

  } catch (error) {
    console.error('Error generating trial balance:', error);

    res.status(500).json({
      error: 'Failed to generate trial balance',
      message: 'An unexpected error occurred while generating the trial balance',
      code: 'TRIAL_BALANCE_ERROR'
    });
  }
});

/**
 * GET /reports/balance-sheet
 * Generate a balance sheet as of a specific date (Time Travel: as_of)
 */
router.get('/balance-sheet', [
  query('as_of')
    .isISO8601()
    .withMessage('as_of date is required and must be in ISO8601 format')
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

    const asOfDate = new Date(req.query.as_of);

    // Get all balance sheet accounts (ASSET, LIABILITY, EQUITY)
    const accounts = await prisma.account.findMany({
      where: {
        type: { in: ['ASSET', 'LIABILITY', 'EQUITY'] },
        isActive: true
      },
      orderBy: [{ type: 'asc' }, { code: 'asc' }]
    });

    const balanceSheet = {
      assets: [],
      liabilities: [],
      equity: []
    };

    let totalAssets = 0;
    let totalLiabilities = 0;
    let totalEquity = 0;

    for (const account of accounts) {
      const balanceData = await prisma.journalLine.aggregate({
        where: {
          accountId: account.id,
          entry: { date: { lte: asOfDate } }
        },
        _sum: { debitCents: true, creditCents: true }
      });

      const debits = balanceData._sum.debitCents || 0;
      const credits = balanceData._sum.creditCents || 0;
      const balance = calculateAccountBalance(debits, credits, account.type);

      // Only include accounts with non-zero balances
      if (balance === 0 && debits === 0 && credits === 0) {
        continue;
      }

      const accountInfo = {
        code: account.code,
        name: account.name,
        balance: Math.abs(balance),
        rawBalance: debits - credits
      };

      if (account.type === 'ASSET') {
        balanceSheet.assets.push(accountInfo);
        totalAssets += balance;
      } else if (account.type === 'LIABILITY') {
        balanceSheet.liabilities.push(accountInfo);
        totalLiabilities += balance;
      } else if (account.type === 'EQUITY') {
        balanceSheet.equity.push(accountInfo);
        totalEquity += balance;
      }
    }

    const isBalanced = Math.abs(totalAssets - (totalLiabilities + totalEquity)) < 100;

    res.json({
      success: true,
      data: {
        asOf: asOfDate.toISOString(),
        asOfDate: asOfDate.toISOString().split('T')[0],
        assets: {
          accounts: balanceSheet.assets,
          total: totalAssets
        },
        liabilities: {
          accounts: balanceSheet.liabilities,
          total: totalLiabilities
        },
        equity: {
          accounts: balanceSheet.equity,
          total: totalEquity
        },
        accountingEquation: {
          assets: totalAssets,
          liabilitiesAndEquity: totalLiabilities + totalEquity,
          isBalanced,
          difference: totalAssets - (totalLiabilities + totalEquity),
          equation: `Assets (${formatCents(totalAssets)}) = Liabilities (${formatCents(totalLiabilities)}) + Equity (${formatCents(totalEquity)})`
        }
      },
      message: `Balance sheet generated as of ${asOfDate.toISOString().split('T')[0]}`
    });

  } catch (error) {
    console.error('Error generating balance sheet:', error);
    res.status(500).json({
      error: 'Failed to generate balance sheet',
      message: 'An unexpected error occurred while generating the balance sheet',
      code: 'BALANCE_SHEET_ERROR'
    });
  }
});

/**
 * GET /reports/account-activity
 * Generate an account activity report showing all transactions for a specific account
 */
router.get('/account-activity', accountActivityValidation, async (req, res) => {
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
      account_code,
      from,
      to,
      limit = 100,
      offset = 0
    } = req.query;

    const fromDate = new Date(from);
    const toDate = new Date(to);

    // Find the account
    const account = await prisma.account.findUnique({
      where: { code: account_code.toUpperCase() }
    });

    if (!account) {
      return res.status(404).json({
        error: 'Account not found',
        message: `No account found with code '${account_code}'`,
        code: 'ACCOUNT_NOT_FOUND'
      });
    }

    // Get opening balance (before the date range)
    const openingBalanceData = await prisma.journalLine.aggregate({
      where: {
        accountId: account.id,
        entry: {
          date: {
            lt: fromDate
          }
        }
      },
      _sum: {
        debitCents: true,
        creditCents: true
      }
    });

    const openingDebits = openingBalanceData._sum.debitCents || 0;
    const openingCredits = openingBalanceData._sum.creditCents || 0;
    const openingBalance = calculateAccountBalance(openingDebits, openingCredits, account.type);

    // Get transactions within the date range
    const [transactions, totalCount] = await Promise.all([
      prisma.journalLine.findMany({
        where: {
          accountId: account.id,
          entry: {
            date: {
              gte: fromDate,
              lte: toDate
            }
          }
        },
        include: {
          entry: {
            select: {
              id: true,
              entryNumber: true,
              date: true,
              narration: true,
              reference: true,
              isReversed: true
            }
          }
        },
        orderBy: [
          { entry: { date: 'asc' } },
          { entry: { createdAt: 'asc' } },
          { lineIndex: 'asc' }
        ],
        take: parseInt(limit),
        skip: parseInt(offset)
      }),
      prisma.journalLine.count({
        where: {
          accountId: account.id,
          entry: {
            date: {
              gte: fromDate,
              lte: toDate
            }
          }
        }
      })
    ]);

    // Calculate running balance
    let runningBalance = openingBalance;
    const transactionDetails = transactions.map(line => {
      const amount = line.debitCents || line.creditCents;
      const type = line.debitCents > 0 ? 'DEBIT' : 'CREDIT';
      
      // Update running balance
      const balanceChange = calculateAccountBalance(line.debitCents, line.creditCents, account.type);
      runningBalance += balanceChange;

      return {
        id: line.id,
        date: line.entry.date,
        entryId: line.entry.id,
        entryNumber: line.entry.entryNumber,
        narration: line.entry.narration,
        reference: line.entry.reference || line.reference,
        description: line.description,
        debitCents: line.debitCents,
        creditCents: line.creditCents,
        amount,
        type,
        balanceChange,
        runningBalance,
        isReversed: line.entry.isReversed
      };
    });

    // Calculate period totals
    const periodDebits = transactions.reduce((sum, line) => sum + line.debitCents, 0);
    const periodCredits = transactions.reduce((sum, line) => sum + line.creditCents, 0);
    const closingBalance = openingBalance + calculateAccountBalance(periodDebits, periodCredits, account.type);

    const typeInfo = getAccountTypeInfo(account.type);

    res.json({
      success: true,
      data: {
        account: {
          code: account.code,
          name: account.name,
          type: account.type,
          typeInfo
        },
        period: {
          from: fromDate.toISOString(),
          to: toDate.toISOString(),
          days: Math.ceil((toDate - fromDate) / (1000 * 60 * 60 * 24)) + 1
        },
        balances: {
          opening: openingBalance,
          closing: closingBalance,
          change: closingBalance - openingBalance
        },
        totals: {
          debits: periodDebits,
          credits: periodCredits,
          netChange: periodDebits - periodCredits
        },
        transactions: transactionDetails,
        pagination: {
          total: totalCount,
          limit: parseInt(limit),
          offset: parseInt(offset),
          hasMore: (parseInt(offset) + parseInt(limit)) < totalCount
        }
      },
      message: `Account activity report for ${account.name} (${transactionDetails.length} transactions)`
    });

  } catch (error) {
    console.error('Error generating account activity report:', error);

    res.status(500).json({
      error: 'Failed to generate account activity report',
      message: 'An unexpected error occurred while generating the account activity report',
      code: 'ACCOUNT_ACTIVITY_ERROR'
    });
  }
});

/**
 * GET /reports/summary
 * Generate summary statistics about the ledger system
 */
router.get('/summary', [
  query('as_of').optional().isISO8601().withMessage('as_of must be in ISO8601 format')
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

    const asOfDate = req.query.as_of ? new Date(req.query.as_of) : new Date();

    // Get basic counts
    const [
      totalAccounts,
      activeAccounts,
      totalEntries,
      totalLines,
      accountsByType
    ] = await Promise.all([
      prisma.account.count(),
      prisma.account.count({ where: { isActive: true } }),
      prisma.journalEntry.count({
        where: {
          date: { lte: asOfDate }
        }
      }),
      prisma.journalLine.count({
        where: {
          entry: {
            date: { lte: asOfDate }
          }
        }
      }),
      prisma.account.groupBy({
        by: ['type'],
        _count: {
          id: true
        },
        where: {
          isActive: true
        }
      })
    ]);

    // Get total amounts by account type
    const amountsByType = {};
    for (const accountType of ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE']) {
      const result = await prisma.journalLine.aggregate({
        where: {
          account: {
            type: accountType,
            isActive: true
          },
          entry: {
            date: { lte: asOfDate }
          }
        },
        _sum: {
          debitCents: true,
          creditCents: true
        }
      });

      const debits = result._sum.debitCents || 0;
      const credits = result._sum.creditCents || 0;
      const balance = calculateAccountBalance(debits, credits, accountType);

      amountsByType[accountType] = {
        debits,
        credits,
        balance,
        netBalance: Math.abs(balance)
      };
    }

    // Get recent activity (last 30 days)
    const thirtyDaysAgo = new Date(asOfDate);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const recentActivity = await prisma.journalEntry.count({
      where: {
        date: {
          gte: thirtyDaysAgo,
          lte: asOfDate
        }
      }
    });

    // Calculate accounting equation: Assets = Liabilities + Equity
    const assets = amountsByType.ASSET?.netBalance || 0;
    const liabilities = amountsByType.LIABILITY?.netBalance || 0;
    const equity = amountsByType.EQUITY?.netBalance || 0;
    const isEquationBalanced = Math.abs(assets - (liabilities + equity)) < 100; // Allow for minor rounding

    res.json({
      success: true,
      data: {
        asOf: asOfDate.toISOString(),
        accounts: {
          total: totalAccounts,
          active: activeAccounts,
          inactive: totalAccounts - activeAccounts,
          byType: accountsByType.reduce((acc, item) => {
            acc[item.type] = item._count.id;
            return acc;
          }, {})
        },
        transactions: {
          totalEntries,
          totalLines,
          averageLinesPerEntry: totalEntries > 0 ? (totalLines / totalEntries).toFixed(2) : 0,
          recentActivity: {
          }
        },
        balances: {
          byAccountType: amountsByType,
          accountingEquation: {
            assets,
            liabilities,
            equity,
            equation: `${formatCents(assets)} = ${formatCents(liabilities)} + ${formatCents(equity)}`,
            isBalanced: isEquationBalanced,
            difference: assets - (liabilities + equity)
          }
        },
        systemHealth: {
          dataIntegrity: {
            accountingEquationBalanced: isEquationBalanced,
            allEntriesHaveLines: totalEntries === 0 || totalLines > 0
          },
          activity: {
            hasRecentActivity: recentActivity > 0,
            entriesPerDay: totalEntries > 0 ? (totalEntries / Math.max(1, Math.ceil((asOfDate - new Date('2025-01-01')) / (1000 * 60 * 60 * 24)))).toFixed(2) : 0
          }
        }
      },
      message: `System summary as of ${asOfDate.toISOString().split('T')[0]}`
    });

  } catch (error) {
    console.error('Error generating summary report:', error);

    res.status(500).json({
      error: 'Failed to generate summary report',
      message: 'An unexpected error occurred while generating the summary report',
      code: 'SUMMARY_REPORT_ERROR'
    });
  }
});

/**
 * GET /reports/general-ledger
 * Generate a general ledger report (all accounts with their transactions)
 */
router.get('/general-ledger', [
  query('from').isISO8601().withMessage('from date is required and must be in ISO8601 format'),
  query('to').isISO8601().withMessage('to date is required and must be in ISO8601 format'),
  query('account_codes').optional().isString().withMessage('account_codes must be a comma-separated string'),
  query('account_type').optional().isIn(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'])
    .withMessage('account_type must be one of: ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE')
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

    const { from, to, account_codes, account_type } = req.query;
    const fromDate = new Date(from);
    const toDate = new Date(to);

    // Build account filter
    const accountWhere = { isActive: true };
    
    if (account_type) {
      accountWhere.type = account_type;
    }
    
    if (account_codes) {
      const codes = account_codes.split(',').map(code => code.trim().toUpperCase());
      accountWhere.code = { in: codes };
    }

    // Get accounts
    const accounts = await prisma.account.findMany({
      where: accountWhere,
      orderBy: [{ type: 'asc' }, { code: 'asc' }]
    });

    if (accounts.length === 0) {
      return res.json({
        success: true,
        data: {
          period: { from: fromDate.toISOString(), to: toDate.toISOString() },
          accounts: [],
          totals: { debits: 0, credits: 0, balanced: true }
        },
        message: 'No accounts found matching the criteria'
      });
    }

    // Generate ledger for each account
    const ledgerAccounts = [];
    let grandTotalDebits = 0;
    let grandTotalCredits = 0;

    for (const account of accounts) {
      // Get opening balance
      const openingBalanceData = await prisma.journalLine.aggregate({
        where: {
          accountId: account.id,
          entry: { date: { lt: fromDate } }
        },
        _sum: { debitCents: true, creditCents: true }
      });

      const openingDebits = openingBalanceData._sum.debitCents || 0;
      const openingCredits = openingBalanceData._sum.creditCents || 0;
      const openingBalance = calculateAccountBalance(openingDebits, openingCredits, account.type);

      // Get period transactions
      const transactions = await prisma.journalLine.findMany({
        where: {
          accountId: account.id,
          entry: {
            date: { gte: fromDate, lte: toDate }
          }
        },
        include: {
          entry: {
            select: {
              id: true,
              entryNumber: true,
              date: true,
              narration: true,
              reference: true
            }
          }
        },
        orderBy: [
          { entry: { date: 'asc' } },
          { entry: { createdAt: 'asc' } }
        ]
      });

      // Calculate period totals
      const periodDebits = transactions.reduce((sum, t) => sum + t.debitCents, 0);
      const periodCredits = transactions.reduce((sum, t) => sum + t.creditCents, 0);
      const closingBalance = openingBalance + calculateAccountBalance(periodDebits, periodCredits, account.type);

      // Format transactions with running balance
      let runningBalance = openingBalance;
      const formattedTransactions = transactions.map(line => {
        const balanceChange = calculateAccountBalance(line.debitCents, line.creditCents, account.type);
        runningBalance += balanceChange;

        return {
          date: line.entry.date,
          entryNumber: line.entry.entryNumber,
          narration: line.entry.narration,
          reference: line.entry.reference || line.reference,
          debitCents: line.debitCents,
          creditCents: line.creditCents,
          runningBalance
        };
      });

      grandTotalDebits += periodDebits;
      grandTotalCredits += periodCredits;

      ledgerAccounts.push({
        code: account.code,
        name: account.name,
        type: account.type,
        typeInfo: getAccountTypeInfo(account.type),
        openingBalance,
        closingBalance,
        periodTotals: {
          debits: periodDebits,
          credits: periodCredits
        },
        transactions: formattedTransactions,
        transactionCount: transactions.length
      });
    }

    res.json({
      success: true,
      data: {
        period: {
          from: fromDate.toISOString(),
          to: toDate.toISOString(),
          days: Math.ceil((toDate - fromDate) / (1000 * 60 * 60 * 24)) + 1
        },
        accounts: ledgerAccounts,
        totals: {
          debits: grandTotalDebits,
          credits: grandTotalCredits,
          balanced: grandTotalDebits === grandTotalCredits,
          accountCount: ledgerAccounts.length,
          totalTransactions: ledgerAccounts.reduce((sum, acc) => sum + acc.transactionCount, 0)
        },
        filters: {
          accountType: account_type || null,
          accountCodes: account_codes ? account_codes.split(',').map(c => c.trim()) : null
        }
      },
      message: `General ledger generated for ${ledgerAccounts.length} accounts`
    });

  } catch (error) {
    console.error('Error generating general ledger:', error);

    res.status(500).json({
      error: 'Failed to generate general ledger',
      message: 'An unexpected error occurred while generating the general ledger',
      code: 'GENERAL_LEDGER_ERROR'
    });
  }
});


module.exports = router;