/*
 * The Schools tab waits here since 4.4. Its list comes from the Ministry of Education, with places
 * found through OpenStreetMap, and Waze's own list of accepted map sources names neither for Cambodia.
 * Once Waze staff or Cambodia's community lead accept the list, run this from the top folder:
 *   node waiting/put-schools-back.cjs
 * It puts the list back into road-check.user.js. Answers people had already saved are still there.
 */
const fs = require('node:fs');
const path = require('node:path');

const DATA = path.join(__dirname, 'schools-data.js');
const SCRIPT = path.join(__dirname, '..', 'road-check.user.js');

/** The script with both lists in it. Everything between the START and END lines is replaced. */
function merge(code, data = fs.readFileSync(DATA, 'utf8')) {
  for (const name of ['SCHOOLS', 'PHNOM PENH']) {
    const block = new RegExp(`/\\* ${name} START \\*/[\\s\\S]*?/\\* ${name} END \\*/`);
    const full = data.match(block);
    if (!full || !block.test(code)) throw new Error(`no ${name} block`);
    code = code.replace(block, () => full[0]);
  }
  return code;
}

module.exports = { merge };
if (require.main === module) {
  fs.writeFileSync(SCRIPT, merge(fs.readFileSync(SCRIPT, 'utf8')));
  console.log('The Schools tab is back in road-check.user.js. Run the tests before you publish it.');
}
