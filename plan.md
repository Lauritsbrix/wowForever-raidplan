# WoW Forever Raid Manager — PLAN.md

Status: udviklingsspecifikation, ikke implementeret. Arbejdssprog: dansk; foreslået UI-sprog: engelsk.

## 1. Mål og afgrænsning
Byg en multi-guild webapp til raid signups, character import, simple raid drafts, manuel gruppefordeling og personlige Discord-reminders. Funktionalitet og et gennemført responsivt design er releasekrav. Ingen vægtet scoring, BiS-analyse, logs eller AI-baseret raidoptimering i MVP.

## 2. Ansvar og stack
- Gemini: implementerer kode, SQL-migrations, tests og dokumentation i den lokale repo.
- ChatGPT: guider opsætning og fejlfinding af Vercel, Supabase og Discord, gennemgår konfiguration og deployment. Kontooprettelse, autorisation og hemmeligheder håndteres af ejeren; ingen eksterne ressourcer er oprettet endnu.
- Produktejer: godkender design, raidregler og release.
- Next.js App Router, TypeScript strict, Tailwind CSS, shadcn/ui som tilgængelige primitives, Zod, Supabase Postgres/Auth, Vercel, Discord REST API. Brug stabile kompatible versioner og commit lockfile. pnpm anbefales.

## 3. Roller og adgang
Roller gælder pr. guild, ikke globalt. Officer og Admin har samme operationelle rettigheder; de kan beholdes som separate labels. Owner er eneste rolle med ejerskabsrettigheder. Raider er en separat medlemsrolle, ikke en Discord-serverrolle.

| Handling | Owner | Admin | Officer | Raider |
|---|---|---|---|---|
| Se guild, raids og publiceret roster | Ja | Ja | Ja | Ja |
| Administrere egne characters og signups | Ja | Ja | Ja | Ja |
| Invitere/fjerne almindelige medlemmer | Ja | Ja | Ja | Nej |
| Oprette/redigere raids og templates | Ja | Ja | Ja | Nej |
| Draft, swap, lock, publish | Ja | Ja | Ja | Nej |
| Consume-regler og reminders | Ja | Ja | Ja | Nej |
| Guild-indstillinger og Discord-kanal | Ja | Ja | Ja | Nej |
| Tildele admin/officer | Ja | Nej | Nej | Nej |
| Transfer ownership / slette guild | Ja | Nej | Nej | Nej |

Forslag til sikker standard: kun owner kan ændre privilegerede roller. Transfer sker atomisk til et eksisterende medlem, tidligere owner bliver admin. Præcis én owner pr. guild. Owner kan ikke forlade guilden uden transfer eller sletning. Sletning kræver eksplicit bekræftelse og stopper reminders. Audit log for roller, transfer, publish og sletning.

## 4. Brugerflows
1. Log ind med Discord via Supabase Auth. Opret profil med stabil Discord user ID, ikke display name som identitet.
2. Opret guild med navn, region, timezone (default Europe/Copenhagen) og invitation. Opret medlemskab som owner i samme transaktion.
3. Medlemmer følger udløbende, tilbagekaldelige invite links og logger ind. Guild-navn alene giver ikke adgang.
4. Tilføj raid character via Armory URL eller character-identifikator. Vis preview med navn, class, observerede talent-grupper (active og alternative) og seneste sync. Bekræft main spec og valgfri off spec manuelt. Flere characters kan tilføjes, én vælges pr. raid signup.
5. Officer opretter raid med navn/type, start, signup deadline, størrelse, rollekrav og eventuelle class-krav. Raid templates kan genbruges. Raidtypen vælges fra det faste raidkatalog nedenfor, og størrelsen fastsættes automatisk. Ingen brugerdefinerede størrelser.
6. Raider vælger character, signup-status (Going / Tentative / Declined) og om off spec accepteres.
7. Officer trykker Draft team, justerer roster og publicerer. Raider ser assigned role, group og consumes.
8. Discord sender reminder på konfigureret tidspunkt inden start. Ændringer efter publish kræver ny publicering; gamle reminders annulleres eller erstattes.

### Fast raidkatalog (godkendt af produktejer)

| Raid | Raidstørrelse | Grupper ved 5 spillere |
|---|---:|---:|
| Barrow Deeps | 10 | 2 |
| Hyjal Summit | 20 | 4 |
| Onyxia's Lair | 40 | 8 |

MVP understøtter disse tre raids. Ved oprettelse vælges raid fra kataloget; størrelse udfyldes automatisk og kan ikke ændres uafhængigt af raidtypen. Officers, admins og owners vælger dato, tid og øvrige krav. Templates kan genbruges, men må ikke ændre raidtypens størrelse. Brug stabile raidtype-ID'er (barrow_deeps, hyjal_summit, onyxias_lair). Ingen brugerdefinerede raidtyper i MVP uden senere godkendelse.

## 5. Armory — verificeret specializations-kontrakt (uden equipment/ilvl)
Blizzard WoW Forever API-verifikation har bekræftet:
- Character lookup anvender `first-name–surname`-slugs uden realm.
- Specializations-endpointet leverer både aktive og alternative talent-grupper via `is_active` og `spent_points`.
- Specs udledes ud fra talent point distribution (`spent_points`). Implementér ikke equipment- eller item-level-opslag.

Brug https://develop.battle.net/ og https://develop.battle.net/access/clients. Gem anonymiserede response fixtures for character lookup og specializations i repo; ingen tokens.

Lav server-only ArmoryProvider med lookupCharacter, getSpecializations og refreshCharacter. Udled observerede specs ud fra `is_active` og `spent_points` i aktive og alternative talent-grupper. Normalisér til ekstern ID, region, character-slug (`first-name-surname`), navn, class, observerede talent-grupper/specs og fetched_at. Vis stale/error status; behold sidste gyldige snapshot ved fejl. Spec bekræftes/justeres af spilleren, fordi aktiv talent-gruppe ikke nødvendigvis svarer til ønsket raidrolle. Ingen scraping som skjult fallback. Hvis API fejler midlertidigt, behold sidste gyldige snapshot og vis tydelig fejlstatus.

Offentlig Armory-data beviser ikke character-ejerskab. MVP: officer kan godkende claims; unik character claim inden for guild, konflikt løses manuelt. Eventuel Battle.net account linking er senere scope.

## 6. Raid draft — deterministisk, uden weights og uden ilvl
Inputs: raid size (10, 20 eller 40), valgfri tank/healer/DPS quotas, valgfri class minimum/maksimum, Going signups, main/off spec, class og manuelt låste slots. Spec-to-role mapping skal passe til Forever og verificeres, ikke genbruges blindt fra Retail. Rollekrav summerer til raid size, når de er angivet.

Foreslået standardregel (godkendt uden ilvl):
- Én plads pr. Discord-bruger pr. raid. Kun Going og godkendte characters er automatisk eligible. Tentative vises som reserve.
- Bevar låste slots. Find en mulig tildeling der opfylder de eksplicitte rolle/class-krav og fylder flest mulige pladser. Brug constraint matching/backtracking eller flow, ikke en vægtet score; undgå greedy valg der blokerer en nødvendig healer.
- Blandt mulige løsninger foretrækkes main spec før accepteret off spec, derefter signup-tid og stabil ID som tie-break. Ingen skjulte class-prioriteter og ingen item level-rangering.
- Hvis krav ikke kan opfyldes, vis præcis hvilke krav der mangler; lad slots stå tomme frem for at opfinde spillere. Vis bench og årsag. Ingen automatisk publicering.
- Hvis ingen rollekrav er valgt, fyld blot størrelse efter main spec, signup-tid og stabil ID; ingen implicit rollefordeling.
- Manuel swap med bench, flyt mellem grupper, ændr assigned spec, lock/unlock, undo og redraft af ulåste slots. Dropdown/knapper skal fungere uden drag-and-drop. Valider dubletter og capacity på serveren. Vis warnings ved manuelle brud på rolle/class-krav; kræv bekræftelse ved publish.
- Gem draft revision og publiceret snapshot separat. Optimistic concurrency/version check for samtidige officer-edits. Published roster ændres ikke af senere Armory sync.

## 7. Raid UI og tabeller
Raid workspace: header med raidnavn, start, status og capacity; Draft team, Redraft unlocked, Publish. Opsummering af roller og manglende krav. Bench og signup-liste ved siden af på desktop, under på mobil.

Vis grupper med fem pladser (foreslået gruppestørrelse): 10 spillere = 2 grupper, 20 = 4 grupper, 40 = 8 grupper. Tomme slots vises. Layout tilpasses den valgte raidstørrelse.

| Navn | Main spec | Off spec |
|---|---|---|
| Eksempel A | Protection | Retribution |
| Eksempel B | Holy | — |
| Ledig plads | — | — |

Class vises med ikon/farve ved navn samt tekst til accessibility. Assigned spec markeres separat med en lille indikator, uden at ændre characterens main spec. Row actions: swap, flyt, lock. Eksempel: 10 spillere = 2 grupper, 20 = 4, 40 = 8. Brug responsivt grid af tabeller, ingen horisontal scroll på normale mobilbredder; kompakt mobilvisning med alle tre felter.

## 8. Consume requirements
Officer kan oprette reusable consume templates og raid-specifikke regler: item/navn, quantity, note, target class (alle eller specifik), target assigned role (alle eller specifik), evt. spec. Class og role kombineres med AND, flere regler med OR via separate rækker. Regler matches mod publiceret assigned role, ikke blot main spec. Samme consume i overlappende regler deduplikeres med højeste quantity som foreslået standard. Preview pr. raider før publish. Vis listen på raid-siden; ingen automatisk antagelse om inventory. Eksempel: alle → 5 Health Potions; Mage DPS → 10 Mana Potions (kun illustrative data, ikke validerede spilkrav).

## 9. Discord app og reminders
Discord Developer Portal: https://discord.com/developers/applications
- Opret Discord application, OAuth2 credentials og bot. Supabase Discord provider bruges til login; bot-installation er et separat flow. Login kræver ikke bot-installation. Brug kun nødvendige OAuth scopes og bot permissions (View Channel, Send Messages, evt. Embed Links).
- Guild owner/admin med passende Discord-serverrettigheder installerer bot og forbinder en kanal. Kontrollér server/kanal server-side; app-guild og Discord-server er forskellige ID'er.
- Personlige reminders via bot REST DM til raiders på publiceret roster. Konfigurer fx 60 min før raid (default, redigerbart). DM indeholder raid, lokal tid via Discord timestamp, character, assigned role/group, personlig consume-liste og link til raid.
- DM kan fejle pga. privacy/server-relation. Registrér leveringsstatus, vis fejl til officer og tilbyd test-DM. Valgfri godkendt fallback til guild-kanal med generel reminder og link, ikke offentliggørelse af personlige lister uden aftale.
- Vercel serverless er ikke en permanent Discord gateway-proces. MVP bruger REST og en scheduled dispatcher. Ingen gateway nødvendig. Slash commands er senere scope.
- Gem UTC timestamps og IANA timezone; håndtér DST. Outbox med due_at, status, attempts, lease, dedupe key og revision. Cron endpoint autentificeres med CRON_SECRET. Claim jobs atomisk, respekter Discord 429 retry_after, bounded retries og log failures. Kontroller aktuel raid revision før afsendelse. Ekstern afsendelse er ikke garanteret exactly-once ved netværksfejl; minimer dubletter og dokumentér risiko.
- Vercel Cron-planens aktuelle frekvens og begrænsninger skal verificeres. Krav: reminder normalt inden for 5 min af due_at. Hvis valgt Vercel-plan ikke understøtter dette, brug Supabase Cron/pg_cron til autentificeret dispatcher eller godkend anden plan. Ingen løfte om præcis levering ved gratis plan.

## 10. Database og sikkerhed
SQL migrations i supabase/migrations, UUID PK hvor relevant, Discord IDs som text (ikke JS number). Alle guild-data isoleres via guild_id og RLS. Foreslåede tabeller:

| Tabel | Centrale felter |
|---|---|
| profiles | user_id, discord_user_id unique, display_name, avatar |
| guilds | id, name, region, timezone, owner_id, deleted_at |
| guild_members | guild_id, user_id, role, joined_at; unique pair |
| guild_invites | guild_id, token_hash, expires_at, revoked_at, created_by |
| characters | guild_id, user_id, external_id, name, class, main_spec, off_spec, claim_status, sync_status, fetched_at |
| character_snapshots | character_id, specializations_json, observed_main_spec, observed_off_spec, fetched_at |
| raid_types | id, name, size; fast seed-katalog med de tre godkendte raids |
| raid_templates | guild_id, raid_type_id, name, size, group_size, role/class constraints |
| raids | guild_id, raid_type_id, template_id, name, start_at, deadline, size, constraints, status, revision |
| raid_signups | raid_id, user_id, character_id, status, allow_offspec, signed_at |
| raid_roster_versions | raid_id, revision, state, created_by, published_at |
| raid_slots | version_id, slot_index, character_id, user_id, assigned_spec, assigned_role, locked, snapshot_json |
| consume_templates / consume_rules | guild_id, template_id/raid_id, item, quantity, class, role, spec, note |
| discord_integrations | guild_id, discord_server_id, channel_id, enabled |
| reminder_settings | guild_id/raid_id, offset_minutes, enabled |
| notification_jobs | raid_id, revision, recipient_id, due_at, status, dedupe_key, attempts, lease_until, last_error |
| audit_log | guild_id, actor_id, action, entity_id, created_at |

Brug foreign keys/composite constraints til at forhindre cross-guild references; unikke signup- og slot-constraints; check constraints på størrelse/quantity, herunder CHECK (size IN (10, 20, 40)) på raids og raid_templates. UI og server validerer samme tre værdier. Seed raid_types via migration; brug en composite foreign key (raid_type_id, size) til raid_types på raids og raid_templates, så en gyldig størrelse ikke kan knyttes til en forkert raidtype. Kataloget er read-only for guild-medlemmer. Indekser guild_id, raid start, membership og pending jobs. Owner invariant og privilegerede mutationer håndteres i transaktioner/RPC med eksplicit authorization. RLS på alle eksponerede tabeller; test både read og write med to guilds. Ingen selvpromovering, ingen adgang til andre guilds via ændrede URL'er. Service-role key kun server-side; almindelige requests bruger brugerens session og RLS. Secrets må aldrig logges. Valider inputs, rate-limit invite/import, beskyt OAuth callback og cron. Audit log uden tokens. Sletning og retention skal dokumenteres, inkl. GDPR og Blizzard API-vilkår.

## 11. Design brief
Reference: https://www.awwwards.com/inspiration/app-clip-card-for-a-web-app-artem-aleksandrov-portfolio
Reference er en iOS-inspireret app clip/card/modal. Gemini skal åbne reference og gennemgå de faktiske billeder før designimplementering; denne plan har ikke verificeret alle visuelle detaljer. Inspireres af card-hierarki, afrundede flader og fokuserede dialogs, ikke en pixelkopi.

Foreslået retning: mørk neutral premium UI, diskrete borders, store men kompakte raid cards, én accentfarve, WoW class colors kun som funktionel information. Ingen tung fantasy-tekstur, neon eller overdreven glassmorphism. Design tokens i CSS: surface, elevated, border, text, muted, accent, radius, spacing. Systemfont eller Inter. Tydelig kontrast, keyboard focus, reduced motion, skeleton/loading, empty/error states. Modal/sheet til character import, raid creation og swap. Desktop sidebar og kompakt mobilnavigation. Test 375, 768 og 1440 px. Godkend mockup før hele UI bygges.

Sider: /login, /guilds, /g/[slug], /g/[slug]/characters, /g/[slug]/members, /g/[slug]/raids, /g/[slug]/raids/[id], /g/[slug]/settings. Dashboard viser næste raid, signup status, egne characters og relevante consumes. Slug skal være unik eller suppleres med ID; aldrig authorization i slug alene.

## 12. Repo og miljø
```text
app/                    # routes, layouts, server actions
components/ui/          # primitives
features/guilds/
features/characters/
features/raids/
features/consumes/
lib/auth/
lib/supabase/
lib/armory/
lib/discord/
lib/draft/              # pure deterministic algorithm
supabase/migrations/
tests/unit/
tests/integration/
tests/e2e/
docs/
plan.md
.env.example
```
Miljøvariabler (navne foreslået): NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY, BLIZZARD_CLIENT_ID, BLIZZARD_CLIENT_SECRET, DISCORD_BOT_TOKEN, DISCORD_APPLICATION_ID, CRON_SECRET, APP_URL. Discord OAuth secret konfigureres i Supabase provider; behøver ikke ligge i Next.js. Brug .env.local lokalt og Vercel environment settings; .env.example har kun placeholders. Adskil dev/preview og production, især database og bot. Commit aldrig secrets.

## 13. Implementeringsrækkefølge og gates
### Fase 0 — afklaring og setup (ChatGPT + ejer)
- [ ] Bekræft Forever API med autentificeret test og fixtures.
- [ ] Opret repo, Supabase dev projekt, Discord app/bot og Vercel projekt.
- [ ] Konfigurer Discord OAuth callback fra Supabase og app redirect allowlist for localhost og godkendt deployment.
- [ ] Godkend rollemodel, draft tie-break, consume overlap og reminder fallback.
- [ ] Godkend UI mockup fra reference. Gate: API-bevis eller eksplicit accepteret manuel fallback.
### Fase 1 — fundament (Gemini)
- [x] Next.js scaffold, tokens, responsive shell, lint/typecheck/test scripts.
- [x] SQL migrations, Discord login, session, guild creation/invite og RBAC/RLS.
- [x] Owner transfer og delete flow. Gate: to-guild isolation og login E2E bestået.
### Fase 2 — characters (Gemini)
- [x] Armory adapter, import preview, manual specs, claim approval, refresh/cache og error states (verificerede Forever-endpoints, `is_active`/`spent_points`, ingen equipment/`ilvl`, tests først).
- [x] Gate: live import, refresh, manual specs og character visibility godkendt (second-account claim approval test udskudt).
### Fase 3 — raids (Gemini)
- [x] Seed fast raidkatalog (`barrow_deeps`, `hyjal_summit`, `onyxias_lair`), automatisk størrelse ved raidvalg og validering af raidtype/størrelse i UI, server og DB.
- [x] Templates, raid CRUD, signup deadlines, signup flow, role/class constraints.
- [x] Pure deterministisk draft engine (uden weights og uden ilvl, isoleret spec-to-role resolver), groups (5 pr. gruppe, `Name | Main spec | Off spec`), bench, swap, locks, undo, revision og publish.
- [x] Gate: live verificering på Dev Supabase + Vercel (commit `6ca10ae`) bestået uden blokerende fejl (`REVISION_CONFLICT`, publiceret revision `#7`, RLS/grants, katalog-validering). Udskudt: multi-player swaps, fuld roster-test og resterende Forever class/spec-mappings.
### Fase 4 — consumes og Discord (Gemini + ChatGPT)
- [ ] Consume editor, preview og personalized matching.
- [ ] Bot installation, channel verification, test DM, notification outbox og cron.
- [ ] Gate: rigtig test-DM, retry/429, cancel/reschedule, timezone/DST, privacy failure.
### Fase 5 — release (alle)
- [ ] Preview deployment, responsive/accessibility polish, security tests og real guild pilot.
- [ ] Production Supabase migrations, Vercel env vars, production redirect URLs og cron smoke test.
- [ ] Dokumentér rollback, backups, logs, driftsansvar og kendte begrænsninger.
- [ ] Gate: alle acceptkriterier nedenfor godkendt af ejer.

## 14. Definition of done
- Discord login fungerer på localhost og production; logout og session expiry virker.
- Guild A kan ikke læse eller ændre Guild B; Raider kan ikke draft/publish; officer kan ikke slette eller transfer; owner transfer atomisk.
- Character import viser korrekte data for en kendt Forever character; fejl håndteres uden tab af sidste snapshot.
- Barrow Deeps = 10, Hyjal Summit = 20 og Onyxia's Lair = 40. Raidvalg udfylder korrekt størrelse automatisk; forkerte kombinationer afvises i UI, server og database.
- 10, 20 og 40 giver præcis det valgte antal slots og henholdsvis 2, 4 og 8 grupper ved fem pladser pr. gruppe. Alle andre størrelser afvises i UI, server og database.
- Draft respekterer krav og locks; off spec kun med samtykke; ingen vægte og ingen ilvl; bench, swap og publish virker. Test tom roster, manglende healer, tie-break på signup-tid/ID og flere chars fra samme bruger.
- Consume matches korrekt for class/assigned role; overlap og quantity håndteres.
- Publiceret raid udløser rigtig Discord reminder med korrekt personlig liste; cancelled raid sender ikke; failure er synlig.
- Alle sider fungerer på mobil og desktop, med tastatur og læsbare tabeller. Ingen placeholder actions i release.
- pnpm lint, typecheck, unit/integration og Playwright E2E passerer; production build virker. README har reproducerbar lokal setup.

## 15. Arbejdsinstruks til Gemini
Læs plan.md før ændringer. Implementér én fase ad gangen. Start med at gennemgå eksisterende repo og foreslå konkrete filer/migrations. Ingen ekstra features, scoring weights, mock-data i production eller ændringer af permissions uden godkendelse. Brug fixtures til tests. Efter hver fase: opdatér checkboxes, list ændrede filer, kommandoer og testresultater, angiv blockers og næste trin. Stop ved manglende credentials/API-kontrakt frem for at opfinde endpoints. ChatGPT håndterer platform-setup sammen med ejeren; Gemini skal levere de præcise config-krav og migrations. Ingen secrets i prompts eller commits.

## 16. Åbne beslutninger
UI-sprog, guild membership på tværs af flere guilds (foreslået tilladt), officer/admin labels, claim approval, gruppestørrelse, tie-break rækkefølge, consume overlap, reminder lead time/fallback og hosting-budget er foreslåede defaults, ikke endeligt godkendte krav. Forever API-kontrakt, spec mapping og Discord/Vercel planbegrænsninger skal verificeres. Første praktiske opgave er Fase 0, ikke at bygge hele appen på antagelser.
