import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Divider,
  IconButton, InputAdornment, MenuItem, Stack, TextField, Tooltip, Typography,
} from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import EditNoteOutlinedIcon from "@mui/icons-material/EditNoteOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import AddCircleOutlineIcon from "@mui/icons-material/AddCircleOutline";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { useTrip } from "../context/TripContext";
import { useTripSettings } from "../context/TripSettingsContext";
import { useExpenses } from "../context/ExpensesContext";
import { useUser } from "../context/UserContext";
import { postExpense } from "../api/expenses";
import { createSplit, getSplits, scanReceipt, updateSplit, type Split } from "../api/splits";
import { prepareReceiptImage } from "../utils/image";
import { resolveTripPeople } from "../utils/people";
import { DEFAULT_CATEGORIES } from "../utils/tripDefaults";
import { errorMessage } from "../utils/errors";
import {
  computeSplit, formatCents, parseDollars, splitSummaryText, type ReceiptLine,
} from "../utils/receiptSplit";
import { track } from "../analytics";

const ONE_OFF = "__one_off__";

type Line = { id: string; description: string; priceText: string; assignees: string[] };

let nextId = 0;
const newLine = (description = "", priceCents: number | null = null, assignees: string[] = []): Line => ({
  id: `line-${++nextId}`,
  description,
  priceText: priceCents === null ? "" : (priceCents / 100).toFixed(2),
  assignees,
});

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const centsText = (cents: number | null | undefined) => (cents ? (cents / 100).toFixed(2) : "");

export default function ReceiptSplitPage() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { splitId } = useParams();
  const [searchParams] = useSearchParams();
  const { trips } = useTrip();
  const { getSettings, loadSettings } = useTripSettings();
  const { addExpenseLocal } = useExpenses();
  const { profile } = useUser();
  const myName = profile?.firstName?.trim() || "Me";

  // ── Where this receipt goes ────────────────────────────────────────────────
  const initialTrip = searchParams.get("trip");
  const [target, setTarget] = useState<string>(
    initialTrip && !splitId ? initialTrip : ONE_OFF
  );
  const isOneOff = target === ONE_OFF;
  const trip = trips.find((t) => t.tripId === target);
  const tripSettings = !isOneOff ? getSettings(target) : null;

  useEffect(() => {
    if (!isOneOff) loadSettings(target);
  }, [isOneOff, target, loadSettings]);

  // ── Receipt contents ───────────────────────────────────────────────────────
  const [stage, setStage] = useState<"capture" | "edit">(splitId ? "edit" : "capture");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(todayLocal);
  const [lines, setLines] = useState<Line[]>([]);
  const [taxText, setTaxText] = useState("");
  const [tipText, setTipText] = useState("");
  const [detectedTotal, setDetectedTotal] = useState<number | null>(null);

  // ── People ─────────────────────────────────────────────────────────────────
  const [oneOffPeople, setOneOffPeople] = useState<string[] | null>(null);
  const [newPerson, setNewPerson] = useState("");
  const people = useMemo(
    () => (isOneOff ? oneOffPeople ?? [myName] : resolveTripPeople(tripSettings)),
    [isOneOff, oneOffPeople, myName, tripSettings]
  );
  const [paidByChoice, setPaidByChoice] = useState("");
  const paidBy = people.includes(paidByChoice)
    ? paidByChoice
    : people.find((p) => p.toLowerCase() === myName.toLowerCase()) ?? people[0] ?? "";

  const categories = tripSettings?.categories?.length ? tripSettings.categories : DEFAULT_CATEGORIES;
  const [categoryChoice, setCategoryChoice] = useState("");
  const category = categories.includes(categoryChoice)
    ? categoryChoice
    : categories.find((c) => c.toLowerCase() === "food") ?? categories[0];

  // ── Status ─────────────────────────────────────────────────────────────────
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [existing, setExisting] = useState<Split | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);

  // Editing a saved one-off split.
  useEffect(() => {
    if (!splitId) return;
    let cancelled = false;
    getSplits()
      .then((all) => {
        if (cancelled) return;
        const split = all.find((s) => s.splitId === splitId);
        if (!split) { setLoadError("That split no longer exists."); return; }
        setExisting(split);
        setTitle(split.title);
        setDate(split.date);
        setLines(split.receiptItems.map((i) => newLine(i.description, i.priceCents, i.assignees)));
        setTaxText(centsText(split.taxCents));
        setTipText(centsText(split.tipCents));
        setOneOffPeople(split.shares.map((s) => s.name));
        setPaidByChoice(split.paidBy);
      })
      .catch((e) => { if (!cancelled) setLoadError(errorMessage(e, "Failed to load the split.")); });
    return () => { cancelled = true; };
  }, [splitId]);

  // ── Derived numbers ────────────────────────────────────────────────────────
  const parsedLines: (ReceiptLine & { valid: boolean })[] = lines.map((l) => {
    const cents = parseDollars(l.priceText);
    return { description: l.description, priceCents: cents ?? 0, assignees: l.assignees, valid: cents !== null };
  });
  const taxCents = parseDollars(taxText) ?? 0;
  const tipCents = parseDollars(tipText) ?? 0;
  const result = computeSplit({ lines: parsedLines, taxCents, tipCents, people });

  const problems: string[] = [];
  if (!title.trim()) problems.push("Give it a name (e.g. the restaurant).");
  if (lines.length === 0) problems.push("Add at least one item.");
  if (parsedLines.some((l) => !l.valid)) problems.push("Fix the item prices marked in red.");
  if ((taxText && parseDollars(taxText) === null) || (tipText && parseDollars(tipText) === null)) {
    problems.push("Tax and tip must be amounts like 4.50.");
  }
  if (result.unassignedCents !== 0) {
    problems.push(`${formatCents(result.unassignedCents)} of items isn't assigned to anyone yet.`);
  }
  if (people.length === 0) problems.push(isOneOff ? "Add the people splitting this." : "This trip has no people yet — add them in Trip Settings.");
  if (result.totalCents <= 0) problems.push("The total must be more than zero.");

  // ── Actions ────────────────────────────────────────────────────────────────
  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setScanError(null);
    setScanning(true);
    try {
      const image = await prepareReceiptImage(file);
      const receipt = await scanReceipt(image);
      track("receipt_scanned", { items: receipt.items.length });
      if (receipt.merchant && !title) setTitle(receipt.merchant);
      if (receipt.date) setDate(receipt.date);
      setLines(receipt.items.map((i) => newLine(i.description, i.priceCents)));
      setTaxText(centsText(receipt.taxCents));
      setTipText(centsText(receipt.tipCents));
      setDetectedTotal(receipt.totalCents);
      if (receipt.items.length === 0) {
        setScanError("No items were found on that receipt. You can add them below.");
      }
      setStage("edit");
    } catch (e) {
      setScanError(errorMessage(e, "Couldn't read that receipt."));
    } finally {
      setScanning(false);
    }
  };

  const updateLine = (id: string, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  const toggleAssignee = (id: string, name: string) =>
    setLines((prev) => prev.map((l) => {
      if (l.id !== id) return l;
      const has = l.assignees.includes(name);
      return { ...l, assignees: has ? l.assignees.filter((n) => n !== name) : [...l.assignees, name] };
    }));

  const setEveryone = (id: string) =>
    setLines((prev) => prev.map((l) => {
      if (l.id !== id) return l;
      const all = people.every((p) => l.assignees.includes(p));
      return { ...l, assignees: all ? [] : [...people] };
    }));

  const assignRestToEveryone = () =>
    setLines((prev) => prev.map((l) =>
      l.assignees.some((n) => people.includes(n)) ? l : { ...l, assignees: [...people] }
    ));

  const addPerson = () => {
    const name = newPerson.trim();
    if (!name) return;
    if (people.some((p) => p.toLowerCase() === name.toLowerCase())) { setNewPerson(""); return; }
    setOneOffPeople([...people, name]);
    setNewPerson("");
  };

  const removePerson = (name: string) => {
    setOneOffPeople(people.filter((p) => p !== name));
    setLines((prev) => prev.map((l) => ({ ...l, assignees: l.assignees.filter((n) => n !== name) })));
  };

  const setTipPercent = (pct: number) => {
    setTipText((Math.round(result.itemsCents * pct) / 10000).toFixed(2));
  };

  const savedItems = () =>
    parsedLines.map((l) => ({
      description: l.description.trim(),
      priceCents: l.priceCents,
      assignees: [...new Set(l.assignees)].filter((n) => people.includes(n)),
    }));

  const handleSave = async () => {
    if (problems.length) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (isOneOff) {
        const input = {
          title: title.trim(),
          date,
          paidBy,
          taxCents,
          tipCents,
          receiptItems: savedItems(),
          shares: result.shares,
          settled: (existing?.settled ?? []).filter((n) => people.includes(n)),
        };
        if (existing) await updateSplit(existing.splitId, input);
        else await createSplit(input);
        track("receipt_split_saved", { kind: "one_off", people: people.length });
        navigate("/splits");
      } else {
        const { expense } = await postExpense({
          tripId: target,
          date,
          description: title.trim(),
          whoPaid: paidBy,
          category,
          cost: result.totalCents / 100,
          shares: result.shares,
          receiptItems: savedItems(),
        });
        addExpenseLocal(expense);
        track("receipt_split_saved", { kind: "trip", people: people.length });
        navigate("/");
      }
    } catch (e) {
      setSaveError(errorMessage(e, "Failed to save."));
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(splitSummaryText(title.trim() || "Receipt", paidBy, result.shares));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setSaveError("Couldn't copy to the clipboard.");
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  const header = (
    <Stack direction="row" alignItems="center" spacing={1}>
      <Button startIcon={<ArrowBackIcon />} size="small" onClick={() => navigate("/splits")}>
        Splits
      </Button>
      <Typography variant="h5" fontWeight={800} sx={{ flex: 1 }}>
        {existing ? "Edit split" : "Split a receipt"}
      </Typography>
    </Stack>
  );

  if (loadError) {
    return <Stack spacing={2}>{header}<Alert severity="error">{loadError}</Alert></Stack>;
  }

  if (stage === "capture") {
    return (
      <Stack spacing={2}>
        {header}
        <Card>
          <CardContent>
            <Stack spacing={2} alignItems="stretch">
              <Typography variant="body1">
                Take a photo of the receipt or upload one, and the items will be read for you.
                You can fix anything that's read wrong before splitting.
              </Typography>
              {scanError && <Alert severity="error">{scanError}</Alert>}
              {scanning ? (
                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ py: 2, justifyContent: "center" }}>
                  <CircularProgress size={22} />
                  <Typography>Reading receipt…</Typography>
                </Stack>
              ) : (
                <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                  <Button variant="contained" size="large" startIcon={<PhotoCameraOutlinedIcon />}
                    onClick={() => cameraInput.current?.click()} sx={{ flex: 1 }}>
                    Take photo
                  </Button>
                  <Button variant="outlined" size="large" startIcon={<UploadFileOutlinedIcon />}
                    onClick={() => uploadInput.current?.click()} sx={{ flex: 1 }}>
                    Upload image
                  </Button>
                </Stack>
              )}
              <Button startIcon={<EditNoteOutlinedIcon />} disabled={scanning}
                onClick={() => { setLines([newLine()]); setStage("edit"); }}>
                Enter items by hand
              </Button>
              {/* capture="environment" opens the rear camera on phones; desktop browsers ignore it. */}
              <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden
                onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = ""; }} />
              <input ref={uploadInput} type="file" accept="image/*" hidden
                onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = ""; }} />
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    );
  }

  const chipSx = (selected: boolean) => ({
    fontWeight: 600,
    ...(selected ? {} : { bgcolor: "transparent" }),
  });

  return (
    <Stack spacing={2}>
      {header}
      {scanError && <Alert severity="warning" onClose={() => setScanError(null)}>{scanError}</Alert>}

      {/* ── Details ── */}
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <TextField select label="Save to" value={target} size="small"
              onChange={(e) => setTarget(e.target.value)} disabled={!!existing}
              helperText={isOneOff ? "Not part of a trip — only you can see it." : "Added as an expense; Settle Up uses the exact amounts below."}>
              <MenuItem value={ONE_OFF}>One-off split</MenuItem>
              {trips.map((t) => <MenuItem key={t.tripId} value={t.tripId}>Trip: {t.name}</MenuItem>)}
            </TextField>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
              <TextField label="Name" placeholder="e.g. Joe's Diner" value={title}
                onChange={(e) => setTitle(e.target.value)} size="small" fullWidth />
              <TextField label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)}
                size="small" slotProps={{ inputLabel: { shrink: true } }} sx={{ minWidth: 170 }} />
              {!isOneOff && (
                <TextField select label="Category" value={category} size="small" sx={{ minWidth: 170 }}
                  onChange={(e) => setCategoryChoice(e.target.value)}>
                  {categories.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                </TextField>
              )}
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      {/* ── People ── */}
      <Card>
        <CardContent>
          <Typography variant="h6" fontWeight={800}>People</Typography>
          <Divider sx={{ my: 1.5 }} />
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mb: isOneOff ? 1.5 : 0 }}>
            {people.map((p) => (
              <Chip key={p} label={p} sx={{ fontWeight: 600 }}
                onDelete={isOneOff && people.length > 1 ? () => removePerson(p) : undefined} />
            ))}
            {people.length === 0 && (
              <Typography variant="body2" sx={{ opacity: 0.7 }}>
                {isOneOff ? "No one yet." : "This trip has no people yet — add them in Trip Settings."}
              </Typography>
            )}
          </Box>
          {isOneOff && (
            <Stack direction="row" spacing={1}>
              <TextField label="Add a person" value={newPerson} size="small" fullWidth
                onChange={(e) => setNewPerson(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addPerson(); }} />
              <Button variant="outlined" startIcon={<AddCircleOutlineIcon />} onClick={addPerson}
                disabled={!newPerson.trim()}>
                Add
              </Button>
            </Stack>
          )}
        </CardContent>
      </Card>

      {/* ── Items ── */}
      <Card>
        <CardContent>
          <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
            <Typography variant="h6" fontWeight={800}>Items</Typography>
            {result.unassignedCents !== 0 && people.length > 0 && (
              <Button size="small" onClick={assignRestToEveryone}>Split unassigned among everyone</Button>
            )}
          </Stack>
          <Typography variant="body2" sx={{ opacity: 0.7, mt: 0.5 }}>
            Tap names to say who had each item. Shared items are split evenly.
          </Typography>
          <Divider sx={{ my: 1.5 }} />
          <Stack spacing={1.5}>
            {lines.map((line, i) => {
              const priceInvalid = parseDollars(line.priceText) === null;
              const assigned = line.assignees.filter((n) => people.includes(n));
              const everyone = people.length > 0 && people.every((p) => assigned.includes(p));
              return (
                <Box key={line.id} sx={{
                  p: 1.5, borderRadius: 2,
                  border: `1px solid ${assigned.length ? alpha(theme.palette.primary.main, 0.2) : alpha(theme.palette.warning.main, 0.5)}`,
                  bgcolor: assigned.length ? alpha(theme.palette.primary.main, 0.03) : alpha(theme.palette.warning.main, 0.05),
                }}>
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    <TextField size="small" placeholder={`Item ${i + 1}`} value={line.description} fullWidth
                      onChange={(e) => updateLine(line.id, { description: e.target.value })}
                      slotProps={{ htmlInput: { "aria-label": `Item ${i + 1} description` } }} />
                    <TextField size="small" value={line.priceText} error={priceInvalid} sx={{ width: 120, flexShrink: 0 }}
                      onChange={(e) => updateLine(line.id, { priceText: e.target.value })}
                      slotProps={{
                        htmlInput: { inputMode: "decimal", "aria-label": `Item ${i + 1} price` },
                        input: { startAdornment: <InputAdornment position="start">$</InputAdornment> },
                      }} />
                    <Tooltip title="Remove item">
                      <IconButton size="small" color="error" aria-label={`Remove item ${i + 1}`}
                        onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, mt: 1 }}>
                    {people.length > 1 && (
                      <Chip size="small" label="Everyone" color={everyone ? "primary" : "default"}
                        variant={everyone ? "filled" : "outlined"} sx={chipSx(everyone)}
                        onClick={() => setEveryone(line.id)} />
                    )}
                    {people.map((p) => {
                      const on = assigned.includes(p);
                      return (
                        <Chip key={p} size="small" label={p} color={on ? "primary" : "default"}
                          variant={on ? "filled" : "outlined"} sx={chipSx(on)}
                          onClick={() => toggleAssignee(line.id, p)} />
                      );
                    })}
                  </Box>
                </Box>
              );
            })}
            <Button startIcon={<AddCircleOutlineIcon />} onClick={() => setLines((prev) => [...prev, newLine()])}
              sx={{ alignSelf: "flex-start" }}>
              Add item
            </Button>
          </Stack>

          <Divider sx={{ my: 2 }} />
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1.5}>
              <TextField label="Tax" size="small" value={taxText} onChange={(e) => setTaxText(e.target.value)}
                error={!!taxText && parseDollars(taxText) === null} fullWidth
                slotProps={{ htmlInput: { inputMode: "decimal" }, input: { startAdornment: <InputAdornment position="start">$</InputAdornment> } }} />
              <TextField label="Tip" size="small" value={tipText} onChange={(e) => setTipText(e.target.value)}
                error={!!tipText && parseDollars(tipText) === null} fullWidth
                slotProps={{ htmlInput: { inputMode: "decimal" }, input: { startAdornment: <InputAdornment position="start">$</InputAdornment> } }} />
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
              <Typography variant="caption" sx={{ opacity: 0.7 }}>Tip:</Typography>
              {[15, 18, 20, 25].map((pct) => (
                <Chip key={pct} size="small" variant="outlined" label={`${pct}%`} onClick={() => setTipPercent(pct)} />
              ))}
            </Stack>
            <Stack direction="row" justifyContent="space-between">
              <Typography variant="body2" sx={{ opacity: 0.75 }}>Items</Typography>
              <Typography variant="body2">{formatCents(result.itemsCents)}</Typography>
            </Stack>
            <Stack direction="row" justifyContent="space-between">
              <Typography fontWeight={800}>Total</Typography>
              <Typography fontWeight={800}>{formatCents(result.totalCents)}</Typography>
            </Stack>
            {detectedTotal !== null && detectedTotal !== result.totalCents && (
              <Alert severity="info">
                The receipt's total reads {formatCents(detectedTotal)}. Check for a missed or misread line,
                or a fee to add as an item.
              </Alert>
            )}
          </Stack>
        </CardContent>
      </Card>

      {/* ── Who owes what ── */}
      <Card>
        <CardContent>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
            <Typography variant="h6" fontWeight={800}>Who owes what</Typography>
            <TextField select label="Paid by" size="small" value={paidBy} sx={{ minWidth: 150 }}
              onChange={(e) => setPaidByChoice(e.target.value)} disabled={people.length === 0}>
              {people.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
          </Stack>
          <Divider sx={{ my: 1.5 }} />
          <Stack spacing={1}>
            {result.people.map((p) => (
              <Stack key={p.name} direction="row" justifyContent="space-between" alignItems="baseline">
                <Box>
                  <Typography fontWeight={700}>{p.name}{p.name === paidBy ? " (paid)" : ""}</Typography>
                  <Typography variant="caption" sx={{ opacity: 0.65 }}>
                    {formatCents(p.itemsCents)} items + {formatCents(p.extrasCents)} tax & tip
                  </Typography>
                </Box>
                <Typography fontWeight={800}>{formatCents(p.cents)}</Typography>
              </Stack>
            ))}
          </Stack>

          {problems.length > 0 && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              {problems.map((p) => <div key={p}>{p}</div>)}
            </Alert>
          )}
          {saveError && <Alert severity="error" sx={{ mt: 2 }}>{saveError}</Alert>}

          <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mt: 2 }}>
            <Button variant="contained" onClick={handleSave} disabled={problems.length > 0 || saving} sx={{ flex: 1 }}>
              {saving ? <CircularProgress size={18} color="inherit" />
                : isOneOff ? (existing ? "Save changes" : "Save split") : `Add to ${trip?.name ?? "trip"}`}
            </Button>
            <Button variant="outlined" startIcon={<ContentCopyOutlinedIcon />} onClick={handleCopy}
              disabled={result.totalCents <= 0 || people.length === 0}>
              {copied ? "Copied!" : "Copy summary"}
            </Button>
          </Stack>
        </CardContent>
      </Card>
    </Stack>
  );
}
