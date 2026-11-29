/**
 * Writing for the showcase screens: the showcase member's single project (goals, a long run of progress, and two
 * published books) and a little progress from other members, so the live figures on the home page (words
 * logged, books published) read as a community and not as one person. All invented; replaced on every run.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Db } from "@/lib/data/db";
import { SupabaseMediaRepository } from "@/lib/data/media";
import { bookCoverUrlFor } from "@/lib/bookCover";
import { storeImage } from "@/lib/media/library";
import { storedEditions } from "@/lib/book-editions";
import { coverPng } from "./covers";
import { showcaseCast } from "./showcase-cast";
import { otherProgress, roundGoal, showcaseProgress, wordsThrough } from "./showcase-progress";
import { SHOWCASE_MEMBER_EMAIL as SHOWCASE_EMAIL } from "./showcase-rows";
import { orgDate } from "./seed";

type Admin = SupabaseClient;

const PROJECT_KEY = "demo-sc-lantern";
const OTHER_PROJECT_PREFIX = "demo-sc-wip-";

async function idOf(admin: Admin, email: string): Promise<string> {
  const { data, error } = await admin.from("members").select("id, name").eq("email", email).single();
  if (error || !data) throw new Error(`members ${email}: ${error?.message}`);
  return data.id as string;
}

export async function seedShowcaseWriting(admin: Admin, now: Date) {
  const memberId = await idOf(admin, SHOWCASE_EMAIL);

  // Her one project, with goals and progress.
  const { error: wipe } = await admin.from("writing_projects").delete().eq("member_id", memberId).like("external_id", "demo-sc-%");
  if (wipe) throw new Error(`writing_projects clear: ${wipe.message}`);
  const { data: project, error: projectError } = await admin
    .from("writing_projects")
    .insert({
      member_id: memberId,
      external_id: PROJECT_KEY,
      title: "The Lantern Map",
      phase: "drafting",
      description: "Book two of the Cartographer's Hedgehog series: the map has run out of ink, and the hedgehog has to follow the lanterns instead.",
      show_on_profile: true,
    })
    .select("id")
    .single();
  if (projectError || !project) throw new Error(`writing_projects: ${projectError?.message}`);
  const media = new SupabaseMediaRepository(admin as unknown as Db);
  const { data: author } = await admin.from("members").select("name").eq("id", memberId).single();
  // Her book's cover is the project's picture too, so My Writing does not show an empty frame.
  const projectCover = await storeImage(media, admin.storage, {
    bytes: await coverPng({ title: "The Lantern Map", author: author?.name ?? "", colors: ["#2f3e5c", "#e8c670"] }),
    title: "The Lantern Map cover",
    ownerMemberId: memberId,
    tags: ["demo", "cover"],
  });
  if (!projectCover.ok) throw new Error(`cover for The Lantern Map: ${projectCover.error}`);
  const { error: coverError } = await admin.from("writing_projects").update({ cover_url: bookCoverUrlFor(projectCover.asset.id), cover_asset_id: projectCover.asset.id }).eq("id", project.id);
  if (coverError) throw new Error(`writing_projects cover: ${coverError.message}`);
  // A display name, so her books do not carry the notice that they have no author name.
  const { error: displayError } = await admin.from("members").update({ display_name: author?.name ?? null }).eq("id", memberId);
  if (displayError) throw new Error(`members display_name: ${displayError.message}`);
  // The first goal ended with room to spare (so it counts as met); the second is a little above her pace, with a month left.
  const progress = showcaseProgress();
  const first = roundGoal(wordsThrough(progress, 12) * 0.9, "down");
  const second = roundGoal(wordsThrough(progress, 0) * 1.2, "up");
  const goals = [
    { external_id: "demo-sc-goal-first", title: `First ${first.toLocaleString("en-US")} words`, description: "The opening act and the first big detour.", target_amount: first, start_date: orgDate(-70, now), end_date: orgDate(-12, now) },
    { external_id: "demo-sc-goal-draft", title: `Reach ${second.toLocaleString("en-US")} words`, description: "A complete first draft before the retreat.", target_amount: second, start_date: orgDate(-70, now), end_date: orgDate(30, now) },
  ].map((g, i) => ({ ...g, member_id: memberId, project_id: project.id, goal_type: "target", measure: "words", show_on_profile: true, sort_position: i }));
  const { error: goalError } = await admin.from("writing_goals").insert(goals);
  if (goalError) throw new Error(`writing_goals: ${goalError.message}`);
  const { error: entryError } = await admin.from("writing_progress_entries").insert(
    progress.map((p) => ({ member_id: memberId, project_id: project.id, entry_date: orgDate(-p.daysAgo, now), measure: "words", mode: "delta", amount: p.amount, tags: [] as string[], external_id: `demo-sc-${p.daysAgo}` })),
  );
  if (entryError) throw new Error(`writing_progress_entries: ${entryError.message}`);

  // A second published book beside the first one the base seed writes (replaced each run).
  const title = "Moss and Mapwork";
  const { error: bookWipe } = await admin.from("member_books").delete().eq("member_id", memberId).eq("title", title);
  if (bookWipe) throw new Error(`member_books clear: ${bookWipe.message}`);
  const stored = await storeImage(media, admin.storage, {
    bytes: await coverPng({ title, author: author?.name ?? "", colors: ["#3b5b4a", "#c9d6a3"] }),
    title: `${title} cover`,
    ownerMemberId: memberId,
    tags: ["demo", "cover"],
  });
  if (!stored.ok) throw new Error(`cover for ${title}: ${stored.error}`);
  const { error: bookError } = await admin.from("member_books").insert({
    member_id: memberId,
    title,
    description: "A short companion for young mapmakers: twelve things a hedgehog learned about getting lost on purpose.",
    genres: ["Fantasy", "Middle Grade"],
    published_date: orgDate(-95, now),
    cover_url: bookCoverUrlFor(stored.asset.id),
    cover_asset_id: stored.asset.id,
    editions: storedEditions([{ format: "ebook", purchase_url: "https://books.example.com/moss-and-mapwork/ebook", price: 2.99 }]),
  });
  if (bookError) throw new Error(`member_books: ${bookError.message}`);

  // Progress from other members, for the community's figures.
  const cast = showcaseCast().filter((m) => m.kind === "active").slice(0, 24);
  const { data: owners, error: ownersError } = await admin.from("members").select("id, email").in("email", cast.map((m) => m.email));
  if (ownersError) throw new Error(`members: ${ownersError.message}`);
  const ownerIds = (owners ?? []).map((o) => o.id as string);
  if (ownerIds.length > 0) {
    const { error } = await admin.from("writing_projects").delete().in("member_id", ownerIds).like("external_id", `${OTHER_PROJECT_PREFIX}%`);
    if (error) throw new Error(`writing_projects clear: ${error.message}`);
  }
  const byEmail = new Map((owners ?? []).map((o) => [o.email as string, o.id as string]));
  const projects = cast.flatMap((m) => (byEmail.has(m.email) ? [{ member_id: byEmail.get(m.email)!, external_id: `${OTHER_PROJECT_PREFIX}${m.key}`, title: "Work in progress", phase: "drafting" }] : []));
  const { data: created, error: createdError } = await admin.from("writing_projects").insert(projects).select("id, external_id");
  if (createdError) throw new Error(`writing_projects: ${createdError.message}`);
  const entries = cast.flatMap((m) => {
    const created_ = (created ?? []).find((p) => p.external_id === `${OTHER_PROJECT_PREFIX}${m.key}`);
    if (!created_) return [];
    return otherProgress(m.key).map((p, i) => ({ member_id: byEmail.get(m.email)!, project_id: created_.id as string, entry_date: orgDate(-p.daysAgo, now), measure: "words", mode: "delta", amount: p.amount, tags: [] as string[], external_id: `demo-sc-${m.key}-${i}` }));
  });
  for (let i = 0; i < entries.length; i += 400) {
    const { error } = await admin.from("writing_progress_entries").insert(entries.slice(i, i + 400));
    if (error) throw new Error(`writing_progress_entries: ${error.message}`);
  }
}
