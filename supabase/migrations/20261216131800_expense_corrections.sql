-- Expense corrections update the stored entry snapshot and move its group revision.
-- The runtime login only ever touches these two columns of entries.
GRANT UPDATE (revision, entry) ON splitdvide_private.entries TO splitdvide_runtime;
