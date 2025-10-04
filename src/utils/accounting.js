/**
 * Accounting Utilities for Double-Entry Bookkeeping
 * 
 * This module contains validation functions and utilities for ensuring
 * proper double-entry bookkeeping principles are followed.
 * 
 * Double-Entry Rules:
 * 1. Every journal entry must have at least 2 lines
 * 2. Total debits must equal total credits
 * 3. Each line must have exactly one of debit OR credit (not both, not neither)
 * 4. No negative amounts allowed
 * 5. Entry date cannot be in the future
 * 6. Total transaction amount must be greater than zero
 */

/**
 * Validates a journal entry according to double-entry bookkeeping rules
 * @param {Object} entry - The journal entry to validate
 * @param {string} entry.date - Entry date (ISO string)
 * @param {string} entry.narration - Entry description
 * @param {Array} entry.lines - Array of journal lines
 * @param {string} entry.lines[].account_code - Account code reference
 * @param {number} [entry.lines[].debit] - Debit amount in cents
 * @param {number} [entry.lines[].credit] - Credit amount in cents
 * @returns {Object} Validation result with isValid boolean and errors array
 */
function validateJournalEntry(entry) {
  const errors = [];
  
  // Basic structure validation
  if (!entry || typeof entry !== 'object') {
    return {
      isValid: false,
      errors: ['Journal entry must be a valid object']
    };
  }

  // Date validation
  if (!entry.date) {
    errors.push('Entry date is required');
  } else {
    const entryDate = new Date(entry.date);
    const now = new Date();
    
    // Check if date is valid
    if (isNaN(entryDate.getTime())) {
      errors.push('Entry date must be a valid date');
    } else {
      // Check if date is in the future (allow same day)
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const entryDateStart = new Date(entryDate.getFullYear(), entryDate.getMonth(), entryDate.getDate());
      
      if (entryDateStart > todayStart) {
        errors.push('Entry date cannot be in the future');
      }
    }
  }

  // Narration validation
  if (!entry.narration || typeof entry.narration !== 'string' || entry.narration.trim().length === 0) {
    errors.push('Entry narration is required and must be a non-empty string');
  } else if (entry.narration.length > 500) {
    errors.push('Entry narration cannot exceed 500 characters');
  }

  // Lines validation
  if (!entry.lines || !Array.isArray(entry.lines)) {
    errors.push('Entry must have an array of lines');
    return { isValid: false, errors };
  }

  if (entry.lines.length < 2) {
    errors.push('Journal entry must have at least 2 lines (double-entry requirement)');
  }

  // Validate each line and calculate totals
  let totalDebits = 0;
  let totalCredits = 0;
  const accountCodes = new Set();

  entry.lines.forEach((line, index) => {
    const lineNumber = index + 1;
    
    // Account code validation
    if (!line.account_code || typeof line.account_code !== 'string' || line.account_code.trim().length === 0) {
      errors.push(`Line ${lineNumber}: Account code is required`);
    } else {
      accountCodes.add(line.account_code);
    }

    // Amount validation
    const debit = line.debit || line.debitCents || 0;
    const credit = line.credit || line.creditCents || 0;

    // Check for valid number types
    if (!Number.isInteger(debit) || !Number.isInteger(credit)) {
      errors.push(`Line ${lineNumber}: Debit and credit amounts must be integers (cents)`);
    }

    // Check for negative amounts
    if (debit < 0) {
      errors.push(`Line ${lineNumber}: Debit amount cannot be negative`);
    }
    if (credit < 0) {
      errors.push(`Line ${lineNumber}: Credit amount cannot be negative`);
    }

    // Check that exactly one of debit or credit is greater than 0
    if (debit > 0 && credit > 0) {
      errors.push(`Line ${lineNumber}: A line cannot have both debit and credit amounts`);
    } else if (debit === 0 && credit === 0) {
      errors.push(`Line ${lineNumber}: A line must have either a debit or credit amount (not both zero)`);
    }

    // Add to totals
    totalDebits += debit;
    totalCredits += credit;
  });

  // Check if total debits equal total credits
  if (totalDebits !== totalCredits) {
    errors.push(`Total debits (${formatCents(totalDebits)}) must equal total credits (${formatCents(totalCredits)})`);
  }

  // Check if transaction has any amount
  if (totalDebits === 0) {
    errors.push('Journal entry must have a non-zero transaction amount');
  }

  // Optional: Check for duplicate account codes in the same entry
  if (accountCodes.size !== entry.lines.length) {
    const duplicates = findDuplicateAccountCodes(entry.lines);
    if (duplicates.length > 0) {
      // This is actually allowed in accounting, but we log it as a warning
      // Some transactions legitimately affect the same account multiple times
      console.warn(`Entry has duplicate account codes: ${duplicates.join(', ')}`);
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    summary: errors.length === 0 ? {
      totalDebits,
      totalCredits,
      lineCount: entry.lines.length,
      accountCount: accountCodes.size,
      isBalanced: totalDebits === totalCredits
    } : null
  };
}

/**
 * Finds duplicate account codes in journal lines
 * @param {Array} lines - Array of journal lines
 * @returns {Array} Array of duplicate account codes
 */
function findDuplicateAccountCodes(lines) {
  const accountCounts = {};
  const duplicates = [];

  lines.forEach(line => {
    const code = line.account_code;
    accountCounts[code] = (accountCounts[code] || 0) + 1;
  });

  Object.entries(accountCounts).forEach(([code, count]) => {
    if (count > 1) {
      duplicates.push(code);
    }
  });

  return duplicates;
}

/**
 * Formats cents amount to currency string for display
 * @param {number} cents - Amount in cents
 * @returns {string} Formatted currency string
 */
function formatCents(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * Validates account type and returns normal balance direction
 * @param {string} accountType - Account type (ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE)
 * @returns {Object} Account type info with normal balance direction
 */
function getAccountTypeInfo(accountType) {
  const accountTypes = {
    ASSET: { normalBalance: 'DEBIT', description: 'Assets increase with debits' },
    EXPENSE: { normalBalance: 'DEBIT', description: 'Expenses increase with debits' },
    LIABILITY: { normalBalance: 'CREDIT', description: 'Liabilities increase with credits' },
    EQUITY: { normalBalance: 'CREDIT', description: 'Equity increases with credits' },
    REVENUE: { normalBalance: 'CREDIT', description: 'Revenue increases with credits' }
  };

  return accountTypes[accountType] || { normalBalance: 'UNKNOWN', description: 'Invalid account type' };
}

/**
 * Calculates the balance for an account considering its normal balance direction
 * @param {number} debits - Total debit amount
 * @param {number} credits - Total credit amount  
 * @param {string} accountType - Account type
 * @returns {number} Account balance (positive = normal balance, negative = opposite)
 */
function calculateAccountBalance(debits, credits, accountType) {
  const rawBalance = debits - credits;
  const accountInfo = getAccountTypeInfo(accountType);
  
  // For debit-normal accounts (ASSET, EXPENSE), positive balance is normal
  // For credit-normal accounts (LIABILITY, EQUITY, REVENUE), negative balance is normal
  if (accountInfo.normalBalance === 'DEBIT') {
    return rawBalance; // Positive = debit balance (normal for assets/expenses)
  } else {
    return -rawBalance; // Positive = credit balance (normal for liabilities/equity/revenue)
  }
}

/**
 * Validates that a journal entry can be used as a reversal
 * @param {Object} originalEntry - The original entry being reversed
 * @param {Object} reversalEntry - The proposed reversal entry
 * @returns {Object} Validation result
 */
function validateReversalEntry(originalEntry, reversalEntry) {
  const errors = [];

  if (!originalEntry || !reversalEntry) {
    errors.push('Both original and reversal entries are required');
    return { isValid: false, errors };
  }

  // Check if the reversal entry exactly negates the original
  if (originalEntry.lines.length !== reversalEntry.lines.length) {
    errors.push('Reversal entry must have the same number of lines as original');
  }

  // Validate that each line in reversal negates the corresponding original line
  originalEntry.lines.forEach((originalLine, index) => {
    if (index >= reversalEntry.lines.length) return;

    const reversalLine = reversalEntry.lines[index];

    if (originalLine.account_code !== reversalLine.account_code) {
      errors.push(`Line ${index + 1}: Account codes must match (original: ${originalLine.account_code}, reversal: ${reversalLine.account_code})`);
    }

    const originalDebit = originalLine.debitCents || 0;
    const originalCredit = originalLine.creditCents || 0;
    const reversalDebit = reversalLine.debitCents || 0;
    const reversalCredit = reversalLine.creditCents || 0;

    // Reversal should flip debit/credit amounts
    if (originalDebit !== reversalCredit || originalCredit !== reversalDebit) {
      errors.push(`Line ${index + 1}: Amounts must be reversed (original D:${originalDebit} C:${originalCredit}, reversal D:${reversalDebit} C:${reversalCredit})`);
    }
  });

  return {
    isValid: errors.length === 0,
    errors
  };
}

module.exports = {
  validateJournalEntry,
  validateReversalEntry,
  getAccountTypeInfo,
  calculateAccountBalance,
  formatCents,
  findDuplicateAccountCodes
};