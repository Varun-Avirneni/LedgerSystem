import { PrismaClient } from '@prisma/client';
import { ApiError, ErrorCodes } from '../utils/errors';

export async function getAccountBalance(
  prisma: PrismaClient,
  accountCode: string,
  asOfDate?: Date
) {
  const account = await prisma.account.findUnique({
    where: { code: accountCode }
  });

  if (!account) {
    throw new ApiError(404, ErrorCodes.RESOURCE_NOT_FOUND, `Account ${accountCode} not found`);
  }

  const balanceQuery = await prisma.journalLine.aggregate({
    where: {
      account: { code: accountCode },
      entry: {
        date: { lte: asOfDate || new Date() },
        status: 'POSTED'
      }
    },
    _sum: {
      debitCents: true,
      creditCents: true
    }
  });

  const debits = balanceQuery._sum.debitCents || 0;
  const credits = balanceQuery._sum.creditCents || 0;
  
  return account.normalBalance === 'DEBIT' 
    ? debits - credits 
    : credits - debits;
}
