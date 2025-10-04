const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function checkDatabaseConnection() {
    try {
        await prisma.$connect();
        console.log('Successfully connected to RDS database');
        
        // Test query
        const accountCount = await prisma.account.count();
        console.log(`Database connection verified. Found ${accountCount} accounts.`);
        
        return true;
    } catch (error) {
        console.error('Database connection failed:', error.message);
        return false;
    } finally {
        await prisma.$disconnect();
    }
}

async function checkTables() {
    try {
        console.log('Checking database tables...\n');

        // Check each table defined in our schema
        const tables = [
            { name: 'accounts', model: prisma.account },
            { name: 'journal_entries', model: prisma.journalEntry },
            { name: 'journal_lines', model: prisma.journalLine },
            { name: 'idempotency_keys', model: prisma.idempotencyKey },
            { name: 'api_keys', model: prisma.apiKey },
            { name: 'audit_logs', model: prisma.auditLog }
        ];

        for (const table of tables) {
            try {
                const count = await table.model.count();
                console.log(`✓ Table ${table.name}: ${count} records`);
            } catch (error) {
                console.error(`✗ Table ${table.name}: Not accessible or not created`);
                console.error(`  Error: ${error.message}`);
            }
        }

        // Get database metadata
        const metadata = await prisma.$queryRaw`
            SELECT table_name, column_name, data_type 
            FROM information_schema.columns 
            WHERE table_schema = 'public'
            ORDER BY table_name, ordinal_position;
        `;

        console.log('\nDetailed Table Structure:');
        let currentTable = '';
        metadata.forEach(column => {
            if (currentTable !== column.table_name) {
                currentTable = column.table_name;
                console.log(`\n${column.table_name}:`);
            }
            console.log(`  ${column.column_name}: ${column.data_type}`);
        });

    } catch (error) {
        console.error('Database check failed:', error);
    } finally {
        await prisma.$disconnect();
    }
}

// Run the check if executed directly
if (require.main === module) {
    checkTables()
        .then(() => process.exit(0))
        .catch(error => {
            console.error('Error:', error);
            process.exit(1);
        });
}

module.exports = { checkDatabaseConnection, checkTables };
