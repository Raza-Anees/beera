import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Save, AlertTriangle } from "lucide-react";
import { FORMATS, GENRES, slugify, type GameProfile } from "@beera/shared";
import { api, ApiError, queryClient } from "../lib/api";
import { Button, Card, Empty, ErrorBox, Field, Input, Select, SectionTitle, Textarea, cn } from "../components/ui";

export type GameEntry = { slug: string; file: string; profile: GameProfile | null; problems: string[] };
type GameDetail = GameEntry & { yaml: string };

const FORMAT_LABEL = { short_30: "30-second short", short_60: "60-second short", long: "Long video (3-10 min)" } as const;
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

function NewGame({ onMade }: { onMade: (slug: string) => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  const make = useMutation({
    mutationFn: () => api<GameProfile>("POST", "/api/games", { name, slug: touched ? slug : slugify(name) }),
    onSuccess: (g) => { setName(""); setSlug(""); setTouched(false); void queryClient.invalidateQueries({ queryKey: ["games"] }); onMade(g.slug); },
  });
  return (
    <Card className="p-6">
      <SectionTitle>New game</SectionTitle>
      <div className="space-y-2.5">
        <Field label="Name"><Input value={name} placeholder="e.g. Block World" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Short name (folder and links)" hint="Can't be changed later.">
          <Input value={touched ? slug : slugify(name)} onChange={(e) => { setTouched(true); setSlug(e.target.value); }} />
        </Field>
        <Button variant="primary" className="w-full" onClick={() => make.mutate()} disabled={!name.trim() || make.isPending}>
          <Plus size={14} /> Add game
        </Button>
        {make.error && <ErrorBox error={(make.error as ApiError).error} />}
      </div>
    </Card>
  );
}

function Editor({ slug }: { slug: string }) {
  const q = useQuery({ queryKey: ["game", slug], queryFn: () => api<GameDetail>("GET", `/api/games/${slug}`) });
  const [tab, setTab] = useState<"form" | "yaml">("form");
  const [p, setP] = useState<GameProfile | null>(null);
  const [yaml, setYaml] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data) { setP(q.data.profile); setYaml(q.data.yaml); if (!q.data.profile) setTab("yaml"); }
  }, [q.data]);

  const save = useMutation({
    mutationFn: (body: { profile?: GameProfile; yaml?: string }) => api<GameDetail>("PUT", `/api/games/${slug}`, body),
    onSuccess: (d) => {
      queryClient.setQueryData(["game", slug], d);
      void queryClient.invalidateQueries({ queryKey: ["games"] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    },
  });

  if (q.isLoading) return <Card className="p-6 text-dim">Loading...</Card>;
  if (q.error) return <ErrorBox error={(q.error as ApiError).error} />;
  const set = <K extends keyof GameProfile>(k: K, v: GameProfile[K]) => setP((old) => (old ? { ...old, [k]: v } : old));

  return (
    <Card className="p-0 overflow-hidden">
      <div className="flex items-center gap-2 border-b border-line px-5 h-16">
        <span className="font-display text-[16px] font-semibold mr-3 whitespace-nowrap">{p?.name ?? slug}</span>
        {(["form", "yaml"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn("h-9 rounded-full px-4 text-[13px] whitespace-nowrap cursor-pointer", tab === t ? "bg-brand text-accent-ink font-semibold" : "text-muted hover:text-ink hover:bg-panel-2")}>
            {t === "form" ? "Profile" : "YAML file"}
          </button>
        ))}
        <span className="ml-auto min-w-0 pl-3 text-[11px] text-dim font-mono truncate" title={q.data?.file}>{q.data?.file}</span>
      </div>

      {q.data && q.data.problems.length > 0 && (
        <div className="m-4 mb-0"><ErrorBox error={{ message: q.data.problems.join("\n"), hint: "Fix these in the YAML file tab." }} /></div>
      )}

      {tab === "form" && p && (
        <div className="p-4 sm:p-5 grid grid-cols-1 xl:grid-cols-2 gap-x-6 gap-y-6 [&>section]:min-w-0">
          <section className="space-y-2.5">
            <SectionTitle>Basics</SectionTitle>
            <Field label="Name"><Input value={p.name} onChange={(e) => set("name", e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Genre">
                <Select value={p.genre} onChange={(e) => set("genre", e.target.value as GameProfile["genre"])}>
                  {GENRES.map((g) => <option key={g}>{g}</option>)}
                </Select>
              </Field>
              <Field label="Whose game is it?">
                <Select value={p.ownership} onChange={(e) => set("ownership", e.target.value as GameProfile["ownership"])}>
                  <option value="developer">I made it</option>
                  <option value="licensed-copy">I own a copy</option>
                </Select>
              </Field>
            </div>
            <Field label="Languages" hint="Comma-separated, e.g. en, ur">
              <Input value={p.languages.join(", ")} onChange={(e) => set("languages", e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} />
            </Field>
            <Field label="Store link (Play Store)"><Input value={p.store_links.play_store} onChange={(e) => set("store_links", { ...p.store_links, play_store: e.target.value })} /></Field>
          </section>

          <section className="space-y-2.5">
            <SectionTitle>Audience and publishing</SectionTitle>
            <div className="grid grid-cols-2 sm:grid-cols-[0.8fr_0.8fr_1.6fr] gap-2.5 [&>*:last-child]:max-sm:col-span-2">
              <Field label="Age from"><Input type="number" value={p.audience.age_min} onChange={(e) => set("audience", { ...p.audience, age_min: Number(e.target.value) })} /></Field>
              <Field label="Age to"><Input type="number" value={p.audience.age_max} onChange={(e) => set("audience", { ...p.audience, age_max: Number(e.target.value) })} /></Field>
              <Field label="Made for kids">
                <Select value={p.audience.made_for_kids === null ? "" : String(p.audience.made_for_kids)}
                  onChange={(e) => set("audience", { ...p.audience, made_for_kids: e.target.value === "" ? null : e.target.value === "true" })}>
                  <option value="">Not decided</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </Select>
              </Field>
            </div>
            {p.audience.made_for_kids === null && (
              <div className="flex gap-2 text-[12px] text-warn"><AlertTriangle size={14} className="shrink-0 mt-0.5" /> Must be decided before anything can be published.</div>
            )}
            <div>
              <span className="block text-[12px] text-dim mb-1">Formats</span>
              <div className="flex gap-4">
                {FORMATS.map((f) => (
                  <label key={f} className="flex items-center gap-1.5 text-[13px]">
                    <input type="checkbox" className="accent-[var(--color-accent)]" checked={p.formats_enabled.includes(f)}
                      onChange={(e) => set("formats_enabled", e.target.checked ? [...p.formats_enabled, f] : p.formats_enabled.filter((x) => x !== f))} />
                    {FORMAT_LABEL[f]}
                  </label>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-2 text-[13px] pt-1">
              <input type="checkbox" className="accent-[var(--color-accent)]" checked={p.auto_publish} onChange={(e) => set("auto_publish", e.target.checked)} />
              Publish without asking me (off by default; publishing comes in Phase 5)
            </label>
          </section>

          <section className="space-y-2.5">
            <SectionTitle>Accounts (this game only)</SectionTitle>
            <Field label="YouTube channel ID"><Input value={p.accounts.youtube.channel_id} onChange={(e) => set("accounts", { ...p.accounts, youtube: { ...p.accounts.youtube, channel_id: e.target.value } })} /></Field>
            <Field label="Facebook Page ID"><Input value={p.accounts.facebook.page_id} onChange={(e) => set("accounts", { ...p.accounts, facebook: { ...p.accounts.facebook, page_id: e.target.value } })} /></Field>
            <Field label="Instagram account ID" hint="Sign-in tokens are kept in the Windows keychain, never in this file. Connecting comes in Phase 5.">
              <Input value={p.accounts.instagram.account_id} onChange={(e) => set("accounts", { ...p.accounts, instagram: { ...p.accounts.instagram, account_id: e.target.value } })} />
            </Field>
          </section>

          <section className="space-y-2.5">
            <SectionTitle>Game bible (what is true about the game)</SectionTitle>
            <Field label="Core loop"><Textarea rows={2} value={p.bible.core_loop} onChange={(e) => set("bible", { ...p.bible, core_loop: e.target.value })} /></Field>
            <Field label="Never show or claim" hint="One per line. Every idea and script is checked against this.">
              <Textarea rows={3} value={p.bible.never_show.join("\n")} onChange={(e) => set("bible", { ...p.bible, never_show: lines(e.target.value) })} />
            </Field>
            <Field label="Tone"><Input value={p.bible.tone} onChange={(e) => set("bible", { ...p.bible, tone: e.target.value })} /></Field>
          </section>

          <div className="col-span-2 flex items-center gap-3 border-t border-line pt-4">
            <Button variant="primary" onClick={() => save.mutate({ profile: p })} disabled={save.isPending}><Save size={14} /> Save profile</Button>
            {saved && <span className="text-ok text-[13px]">Saved to game.yaml</span>}
            {save.error && <div className="flex-1"><ErrorBox error={(save.error as ApiError).error} /></div>}
          </div>
        </div>
      )}

      {tab === "yaml" && (
        <div className="p-4 space-y-3">
          <Textarea rows={24} spellCheck={false} className="font-mono text-[12px]" value={yaml} onChange={(e) => setYaml(e.target.value)} />
          <div className="flex items-center gap-3">
            <Button variant="primary" onClick={() => save.mutate({ yaml })} disabled={save.isPending}><Save size={14} /> Save YAML</Button>
            {saved && <span className="text-ok text-[13px]">Saved</span>}
            <span className="text-[12px] text-dim">Checked against the same rules as the form. Nothing is written if a rule fails.</span>
          </div>
          {save.error && <ErrorBox error={(save.error as ApiError).error} />}
        </div>
      )}
    </Card>
  );
}

export function Games() {
  const games = useQuery({ queryKey: ["games"], queryFn: () => api<GameEntry[]>("GET", "/api/games") });
  const [slug, setSlug] = useState<string | null>(null);
  const current = slug ?? games.data?.[0]?.slug ?? null;
  return (
    <div className="px-4 sm:px-8 pb-10 pt-1 grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-6 max-w-[1300px]">
      <div className="space-y-4">
        <Card className="p-3">
          {(games.data ?? []).map((g) => (
            <button key={g.slug} onClick={() => setSlug(g.slug)}
              className={cn("w-full text-left rounded-2xl px-4 py-2.5 cursor-pointer", current === g.slug ? "bg-brand-soft shadow-[inset_0_0_0_1px_rgb(255_140_198/0.28)]" : "hover:bg-panel-2")}>
              <div className="text-[13px] font-medium flex items-center gap-2">
                {g.profile?.name ?? g.slug}
                {g.problems.length > 0 && <AlertTriangle size={13} className="text-bad" />}
              </div>
              <div className="text-[11px] text-dim">{g.profile ? `${g.profile.genre} · ${g.profile.formats_enabled.length} format(s)` : "has problems"}</div>
            </button>
          ))}
          {games.data?.length === 0 && <div className="p-3 text-dim text-[13px]">No games yet.</div>}
        </Card>
        <NewGame onMade={setSlug} />
      </div>
      <div>{current ? <Editor key={current} slug={current} /> : <Empty>Add your first game on the left.</Empty>}</div>
    </div>
  );
}
