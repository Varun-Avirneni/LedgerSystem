import { PrismaClient } from '@prisma/client';

export async function validateJournalEntry(
  prisma: PrismaClient,
  entry: {
    date: Date;
    lines: Array<{
      account_code: string;
      debit: number;
      credit: number;
    }>;
  }
) {
  // Check if date is in future
  if (entry.date > new Date()) {
    throw new Error('Future dated entries are not allowed');
  }

  // Validate line items
  let totalDebits = 0;
  let totalCredits = 0;

  for (const line of entry.lines) {
    if (line.debit > 0 && line.credit > 0) {
      throw new Error('Line item cannot have both debit and credit');
    }
    if (line.debit === 0 && line.credit === 0) {
      throw new Error('Line item must have either debit or credit');
    }
    
    totalDebits += line.debit;
    totalCredits += line.credit;
  }

  // Check if entry is balanced
  if (totalDebits !== totalCredits) {
    throw new Error('Journal entry must be balanced');
  }

  return true;
}
