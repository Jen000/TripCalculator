import { useState } from "react";
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import { updateExpense, type Expense } from "../api/expenses";
import { DEFAULT_CATEGORIES } from "../utils/tripDefaults";
import { errorMessage } from "../utils/errors";

interface Props {
  expense: Expense | null;
  open: boolean;
  onClose: () => void;
  onSaved: (updated: Expense) => void;
  people?: string[];
  categories?: string[];
}

export default function ExpenseEditDialog({ expense, open, onClose, ...rest }: Props) {
  if (!expense) return null;
  // Keyed by expense so the form state is rebuilt whenever a different
  // expense is opened.
  return <EditForm key={expense.expenseId} expense={expense} open={open} onClose={onClose} {...rest} />;
}

function EditForm({
  expense, open, onClose, onSaved, people = [], categories = DEFAULT_CATEGORIES,
}: Props & { expense: Expense }) {
  const [date, setDate] = useState(expense.date);
  const [description, setDescription] = useState(expense.description);
  const [whoPaid, setWhoPaid] = useState(expense.whoPaid);
  const [category, setCategory] = useState(expense.category);
  const [cost, setCost] = useState((expense.costCents / 100).toFixed(2));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep the expense's current values selectable even if they've since been
  // removed from the trip's people/category lists.
  const personOptions = people.length > 0 && whoPaid && !people.includes(whoPaid)
    ? [...people, whoPaid] : people;
  const categoryOptions = category && !categories.includes(category)
    ? [...categories, category] : categories;

  // Discard unsaved edits so reopening the same expense starts clean.
  const handleCancel = () => {
    setDate(expense.date);
    setDescription(expense.description);
    setWhoPaid(expense.whoPaid);
    setCategory(expense.category);
    setCost((expense.costCents / 100).toFixed(2));
    setError(null);
    onClose();
  };

  const isItemized = !!expense.shares?.length;
  const keepsItemized = isItemized && Math.round(Number(cost) * 100) === expense.costCents;

  const handleSave = async () => {
    setError(null);

    const costNumber = Number(cost);
    if (!Number.isFinite(costNumber) || costNumber < 0) {
      setError("Please enter a valid cost.");
      return;
    }

    setSaving(true);
    try {
      const result = await updateExpense(expense.expenseId, expense.tripId, {
        date,
        description: description.trim(),
        whoPaid: whoPaid.trim(),
        category,
        cost: costNumber,
        // An itemized split only stays valid while the total is unchanged
        ...(keepsItemized ? { shares: expense.shares, receiptItems: expense.receiptItems } : {}),
      });
      onSaved(result.expense);
      onClose();
    } catch (e) {
      setError(errorMessage(e, "Failed to update expense."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : handleCancel} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>Edit Expense</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}

          <TextField
            label="Date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
            fullWidth
            disabled={saving}
          />
          <TextField
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            fullWidth
            disabled={saving}
          />
          {personOptions.length > 0 ? (
            <TextField
              select
              label="Who Paid"
              value={whoPaid}
              onChange={(e) => setWhoPaid(e.target.value)}
              fullWidth
              disabled={saving}
            >
              {personOptions.map((p) => (
                <MenuItem key={p} value={p}>{p}</MenuItem>
              ))}
            </TextField>
          ) : (
            <TextField
              label="Who Paid"
              value={whoPaid}
              onChange={(e) => setWhoPaid(e.target.value)}
              fullWidth
              disabled={saving}
            />
          )}
          <TextField
            select
            label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            fullWidth
            disabled={saving}
          >
            {categoryOptions.map((c) => (
              <MenuItem key={c} value={c}>{c}</MenuItem>
            ))}
          </TextField>
          <TextField
            label="Cost"
            type="number"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            slotProps={{ htmlInput: { min: 0, step: "0.01" } }}
            fullWidth
            disabled={saving}
            helperText={isItemized
              ? keepsItemized
                ? "Split by receipt items. Changing the cost switches it back to the trip's split rules."
                : "The cost changed, so the receipt-item split will be removed and the trip's split rules used."
              : undefined}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={handleCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={handleSave}
          disabled={saving || !date || !description.trim() || !whoPaid.trim()}
        >
          {saving ? <CircularProgress size={18} color="inherit" /> : "Save"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
