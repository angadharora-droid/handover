// One-off repair for checklist entries saved before the kitchen areas were
// renamed (25 Jun 2026):
//
//   Kitchen           -> Main Kitchen
//   Main Kitchen      -> Main Kitchen Equipment
//   Base Kitchen      -> Base Kitchen Equipment
//   Satellite Kitchen -> Base Kitchen
//
// Entries saved before the rename still carry the old area name, so they no
// longer match a checklist item: the checklist shows those items as not
// started, and reports listed them under the wrong area by bare id (K-2, H-1…).
//
// An entry is moved only when its item is NOT in the area it is saved under
// but IS in the renamed area. The old and new item ids of each area don't
// overlap, so work saved after the rename is never touched. If the item was
// already re-entered under the new area, the more recently updated entry is
// kept. Last-updated times are preserved.
//
// Dry run by default — prints what it would do and changes nothing:
//   npm run fix-renamed-areas
// Then make the changes:
//   npm run fix-renamed-areas -- --apply

import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Entry } from './models/Entry.js';
import { CustomItem } from './models/CustomItem.js';
import { CHECKLIST, isValidItem, isValidRoom } from './data/checklist.js';

const RENAMED = {
  Kitchen: 'Main Kitchen',
  'Main Kitchen': 'Main Kitchen Equipment',
  'Base Kitchen': 'Base Kitchen Equipment',
  'Satellite Kitchen': 'Base Kitchen',
};

const apply = process.argv.includes('--apply');

function describe(e) {
  const when = e.updatedAt ? new Date(e.updatedAt).toISOString().slice(0, 16).replace('T', ' ') : '';
  return `${e.area} › ${e.itemId}${e.room ? ` (room ${e.room})` : ''} [${e.status || 'no status'}${
    e.updatedByName ? `, ${e.updatedByName}` : ''
  }${when ? `, ${when} UTC` : ''}]`;
}

// Does this entry point at an item that exists today (template or custom)?
async function isKnown(e) {
  if (!CHECKLIST[e.area] || !isValidRoom(e.area, e.room)) return false;
  if (isValidItem(e.area, e.itemId)) return true;
  if (!mongoose.isValidObjectId(e.itemId)) return false;
  return !!(await CustomItem.exists({ _id: e.itemId, handover: e.handover, area: e.area, room: e.room }));
}

async function run() {
  await connectDB();
  console.log(apply ? 'APPLYING changes\n' : 'DRY RUN — nothing will be changed (pass --apply to write)\n');

  let moved = 0;
  let superseded = 0;

  const candidates = await Entry.find({ area: { $in: Object.keys(RENAMED) } }).lean();
  for (const e of candidates) {
    const to = RENAMED[e.area];
    if (isValidItem(e.area, e.itemId) || !isValidItem(to, e.itemId)) continue;

    const target = { handover: e.handover, area: to, room: e.room, itemId: e.itemId };
    const clash = await Entry.findOne(target).lean();

    if (clash && new Date(clash.updatedAt) >= new Date(e.updatedAt)) {
      // Re-entered under the new area since — the old entry is out of date.
      console.log(`drop  ${describe(e)}\n        already set under ${to}: ${describe(clash)}`);
      if (apply) await Entry.deleteOne({ _id: e._id });
      superseded += 1;
      continue;
    }

    console.log(`move  ${describe(e)}  →  ${to}${clash ? `  (replaces older ${describe(clash)})` : ''}`);
    if (apply) {
      if (clash) await Entry.deleteOne({ _id: clash._id });
      // timestamps:false keeps the original "last updated" time and author.
      await Entry.updateOne({ _id: e._id }, { $set: { area: to } }, { timestamps: false });
    }
    moved += 1;
  }

  // Anything still pointing at an item that no longer exists (e.g. the removed
  // "Licenses – Lessee" section). Reports skip these; listed here for review.
  const leftovers = [];
  for (const e of await Entry.find({}).lean()) {
    const willMove =
      RENAMED[e.area] && !isValidItem(e.area, e.itemId) && isValidItem(RENAMED[e.area], e.itemId);
    if (!willMove && !(await isKnown(e))) leftovers.push(e);
  }

  console.log(
    `\n${apply ? 'Moved' : 'Would move'} ${moved} entr${moved === 1 ? 'y' : 'ies'}, ${
      apply ? 'dropped' : 'would drop'
    } ${superseded} out-of-date entr${superseded === 1 ? 'y' : 'ies'}.`
  );
  if (leftovers.length) {
    console.log(`\n${leftovers.length} entr${leftovers.length === 1 ? 'y has' : 'ies have'} no matching checklist item and ${
      leftovers.length === 1 ? 'is' : 'are'
    } left as is (reports skip ${leftovers.length === 1 ? 'it' : 'them'}):`);
    leftovers.forEach((e) => console.log(`  ${describe(e)}`));
  }
}

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
