import express from 'express';
import { journalEntriesRouter } from './routes/journalEntries';

const app = express();

// Basic middleware
app.use(express.json());

// Routes without auth
app.use('/api/journal-entries', journalEntriesRouter);

// Simple error handler
app.use((err: any, req: any, res: any, next: any) => {
  console.error(err);
  res.status(err.statusCode || 500).json({
    error: err.name || 'InternalServerError',
    message: err.message || 'An unexpected error occurred',
    code: err.code || 'INTERNAL_ERROR'
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

export default app;
