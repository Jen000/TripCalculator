import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, IconButton,
  Skeleton, Stack, Tooltip, Typography,
} from "@mui/material";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import { useNavigate } from "react-router-dom";

import { deleteSplit, getSplits, toSplitInput, updateSplit, type Split } from "../api/splits";
import { errorMessage } from "../utils/errors";
import { formatCents, splitSummaryText } from "../utils/receiptSplit";

export default function SplitsPage() {
  const navigate = useNavigate();
  const [splits, setSplits] = useState<Split[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Split | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSplits()
      .then((list) => { if (!cancelled) setSplits(list); })
      .catch((e) => { if (!cancelled) { setError(errorMessage(e, "Failed to load splits.")); setSplits([]); } });
    return () => { cancelled = true; };
  }, []);

  const replace = (updated: Split) =>
    setSplits((prev) => prev?.map((s) => (s.splitId === updated.splitId ? updated : s)) ?? prev);

  const toggleSettled = async (split: Split, name: string) => {
    const settled = split.settled.includes(name)
      ? split.settled.filter((n) => n !== name)
      : [...split.settled, name];
    setBusy(`${split.splitId}:${name}`);
    setError(null);
    try {
      replace(await updateSplit(split.splitId, { ...toSplitInput(split), settled }));
    } catch (e) {
      setError(errorMessage(e, "Failed to update."));
    } finally {
      setBusy(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(`delete:${deleteTarget.splitId}`);
    setError(null);
    try {
      await deleteSplit(deleteTarget.splitId);
      setSplits((prev) => prev?.filter((s) => s.splitId !== deleteTarget.splitId) ?? prev);
      setDeleteTarget(null);
    } catch (e) {
      setError(errorMessage(e, "Failed to delete."));
    } finally {
      setBusy(null);
    }
  };

  const copy = async (split: Split) => {
    try {
      await navigator.clipboard.writeText(splitSummaryText(split.title, split.paidBy, split.shares));
      setCopiedId(split.splitId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setError("Couldn't copy to the clipboard.");
    }
  };

  return (
    <Stack spacing={2}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={800}>Receipt Splits</Typography>
        <Button variant="contained" startIcon={<ReceiptLongOutlinedIcon />} onClick={() => navigate("/splits/new")}>
          Split a receipt
        </Button>
      </Stack>
      <Typography variant="body2" sx={{ opacity: 0.75 }}>
        One-off splits that aren't part of a trip. To split a receipt on a trip, choose the trip
        under <b>Save to</b> and it's added as an expense.
      </Typography>

      {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}

      {splits === null ? (
        <Stack spacing={2}>
          {[0, 1].map((i) => <Skeleton key={i} variant="rounded" height={140} />)}
        </Stack>
      ) : splits.length === 0 ? (
        <Alert severity="info">No one-off splits yet.</Alert>
      ) : (
        splits.map((split) => {
          const owing = split.shares.filter((s) => s.name !== split.paidBy && s.cents !== 0);
          const allSettled = owing.every((s) => split.settled.includes(s.name));
          return (
            <Card key={split.splitId}>
              <CardContent>
                <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="h6" fontWeight={800}>{split.title}</Typography>
                      {allSettled && owing.length > 0 && <Chip size="small" color="success" label="Settled" />}
                    </Stack>
                    <Typography variant="body2" sx={{ opacity: 0.7 }}>
                      {split.date} · {formatCents(split.totalCents)} · paid by {split.paidBy}
                    </Typography>
                  </Box>
                  <Stack direction="row">
                    <Tooltip title={copiedId === split.splitId ? "Copied!" : "Copy summary"}>
                      <IconButton size="small" aria-label="Copy summary" onClick={() => copy(split)}>
                        <ContentCopyOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Edit">
                      <IconButton size="small" aria-label="Edit" onClick={() => navigate(`/splits/${split.splitId}`)}>
                        <EditOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete">
                      <IconButton size="small" color="error" aria-label="Delete" onClick={() => setDeleteTarget(split)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                </Stack>
                <Divider sx={{ my: 1.5 }} />
                {owing.length === 0 ? (
                  <Typography variant="body2" sx={{ opacity: 0.7 }}>Nobody owes anything.</Typography>
                ) : (
                  <Stack spacing={0.5}>
                    {owing.map((s) => {
                      const key = `${split.splitId}:${s.name}`;
                      const paid = split.settled.includes(s.name);
                      return (
                        <Stack key={s.name} direction="row" alignItems="center" justifyContent="space-between">
                          <Typography sx={{ textDecoration: paid ? "line-through" : "none", opacity: paid ? 0.6 : 1 }}>
                            <b>{s.name}</b> owes {split.paidBy} {formatCents(s.cents)}
                          </Typography>
                          <FormControlLabel
                            label="Paid"
                            labelPlacement="start"
                            control={busy === key
                              ? <CircularProgress size={18} sx={{ m: 1.2 }} />
                              : <Checkbox checked={paid} onChange={() => toggleSettled(split, s.name)} />}
                          />
                        </Stack>
                      );
                    })}
                  </Stack>
                )}
              </CardContent>
            </Card>
          );
        })
      )}

      <Dialog open={!!deleteTarget} onClose={busy ? undefined : () => setDeleteTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Delete split?</DialogTitle>
        <DialogContent>
          <Alert severity="warning"><b>{deleteTarget?.title}</b> will be permanently deleted.</Alert>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeleteTarget(null)} disabled={!!busy}>Cancel</Button>
          <Button color="error" variant="contained" onClick={confirmDelete} disabled={!!busy}>
            {busy ? "Deleting…" : "Delete"}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
