const db = require('./db');

class AccountService {
    /**
     * Create a new account.
     * @param {Object} data - Account details
     */
    async create(data) {
        if (!data.code || !data.name || !data.type) {
            throw new Error("Missing required fields: code, name, or type.");
        }

        return db.account.create({
            data: {
                code: data.code.trim().toUpperCase(),
                name: data.name.trim(),
                type: data.type.trim(),
                isActive: data.isActive ?? true
            }
        });
    }

    /**
     * Find an account by its code (case-insensitive)
     */
    async findByCode(code) {
        if (!code) throw new Error("Account code is required.");

        return db.account.findUnique({
            where: { code: code.toUpperCase() },
            include: {
                _count: {
                    select: { lines: true }
                }
            }
        });
    }

    /**
     * List all accounts with filters + pagination
     */
    async list(filters = {}, pagination = {}) {
        const { type, active } = filters;
        const { limit = 20, offset = 0 } = pagination;

        const where = {};
        if (type) where.type = type;
        if (active !== undefined) where.isActive = active;

        const [accounts, total] = await Promise.all([
            db.account.findMany({
                where,
                orderBy: [{ type: 'asc' }, { code: 'asc' }],
                take: limit,
                skip: offset,
                include: {
                    _count: { select: { lines: true } }
                }
            }),
            db.account.count({ where })
        ]);

        return {
            total,
            limit,
            offset,
            results: accounts
        };
    }

    /**
     * Get account balance as of a specific date
     */
    async getBalance(accountId, asOfDate = new Date()) {
        if (!accountId) throw new Error("accountId is required.");

        const result = await db.journalLine.aggregate({
            where: {
                accountId,
                entry: { date: { lte: asOfDate } }
            },
            _sum: {
                debitCents: true,
                creditCents: true
            },
            _count: { id: true }
        });

        const debit = result._sum.debitCents || 0;
        const credit = result._sum.creditCents || 0;
        const balance = debit - credit;

        return {
            debitCents: debit,
            creditCents: credit,
            balanceCents: balance,
            transactionCount: result._count.id
        };
    }

    /**
     * Get recent transactions for a given account
     */
    async getRecentTransactions(accountId, limit = 10) {
        if (!accountId) throw new Error("accountId is required.");

        return db.journalLine.findMany({
            where: { accountId },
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
            orderBy: { createdAt: 'desc' },
            take: limit
        });
    }

    /**
     * Update account by code
     */
    async update(code, updates) {
        if (!code) throw new Error("Account code is required.");
        if (!updates || Object.keys(updates).length === 0) {
            throw new Error("No updates provided.");
        }

        // Only allow valid fields
        const allowedFields = ['name', 'type', 'isActive'];
        const data = {};

        for (const key of allowedFields) {
            if (key in updates) {
                data[key] = key === 'name' ? updates[key].trim() : updates[key];
            }
        }

        if (Object.keys(data).length === 0) {
            throw new Error("No valid fields to update.");
        }

        return db.account.update({
            where: { code: code.toUpperCase() },
            data
        });
    }
}

module.exports = new AccountService();
