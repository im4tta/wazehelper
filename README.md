# ពិនិត្យផ្លូវ / Road Check

An unofficial helper for the Waze Map Editor, in Khmer and English. It helps Khmer map editors find road mistakes, fix one road at a time with a look before each change, write road names properly and learn step by step. It never saves or sends for you.

Not made, approved or supported by Waze.

**About version 4.5.0:** every check and button passes automatic tests in a stand-in for the editor. It has not yet been tried in the real editor, on Windows or on a Mac. Start in practice mode, and look over every change before you save or send it.

## ខ្មែរ

ជំនួយក្រៅផ្លូវការសម្រាប់ Waze Map Editor។ វាជួយអ្នករកកំហុសលើផ្លូវ កែម្ដងមួយផ្លូវ ដាក់ឈ្មោះផ្លូវឱ្យត្រឹមត្រូវ និងរៀនម្ដងមួយជំហាន។ វាមិនរក្សាទុក និងមិនផ្ញើជំនួសអ្នកឡើយ។

**អំពីកំណែ 4.5.0៖** ការពិនិត្យ និងប៊ូតុងទាំងអស់បានឆ្លងកាត់ការសាកល្បងស្វ័យប្រវត្តិ ក្នុងកម្មវិធីសាកល្បងដែលធ្វើត្រាប់តាមកម្មវិធីពិត។ វាមិនទាន់ត្រូវបានសាកក្នុងកម្មវិធីពិតនៅឡើយទេ ទាំងលើ Windows និង Mac។ សូមចាប់ផ្ដើមក្នុង Practice mode ហើយពិនិត្យការកែនីមួយៗ មុនរក្សាទុក ឬផ្ញើ។

### ការកែនីមួយៗធ្វើដូចម្ដេច

1. ជ្រើសរើសផ្លូវមួយ រួចចុចប៊ូតុងកែ។ មិនទាន់មានអ្វីប្ដូរទេ។
2. មើលតម្លៃចាស់ និងតម្លៃថ្មី ព្រមទាំងបន្ទាត់ពណ៌ផ្កាឈូកលើផែនទី។
3. ចុច **កែដូចនេះ** ឬ **បោះបង់**។
4. ពិនិត្យលទ្ធផល រួចរក្សាទុកដោយខ្លួនឯង៖ **Ctrl + S** លើ Windows ឬ **⌘ Cmd + S** លើ Mac។ រង់ចាំឱ្យ Waze បញ្ជាក់ថាបានរក្សាទុក មុនកែបន្ត។

ក្រោយការកែ 5 Script រំលឹកឱ្យរក្សាទុក។ ពេលមានការកែ 10 មិនទាន់រក្សាទុក ប៊ូតុងកែរបស់វាឈប់រង់ចាំ រហូតដល់អ្នករក្សាទុករួច។ បើធ្វើខុស ផ្ទាំង **សំណើ** មានសារសម្រាប់ចម្លងប្រាប់ក្រុម។

### ដំឡើង

1. បន្ថែម Tampermonkey ទៅក្នុង Chrome, Edge ឬ Firefox នៅលើកុំព្យូទ័រ។
2. ក្នុង Chrome ឬ Edge សូមចុចស្ដាំលើរូប Tampermonkey (លើ Mac៖ សង្កត់ Control រួចចុច ឬចុចដោយម្រាមដៃពីរ) ចុច **Manage Extension** រួចបើក **Allow User Scripts**។
3. បើក [Road Check លើ Greasy Fork](https://greasyfork.org/scripts/612731) រួចចុចប៊ូតុងដំឡើង។
4. ផ្ទុក Waze Map Editor ឡើងវិញ។ ប៊ូតុង **ពិនិត្យផ្លូវ** បង្ហាញនៅខាងលើផែនទី។

បើអ្នកធ្លាប់ប្រើកំណែចាស់ ការកំណត់របស់អ្នកនៅដដែល។

### ទើបចាប់ផ្ដើម?

បើកផ្ទាំង **រៀន**។ មាន 9 ជំហាន ពីការសាកល្បងដំបូង ដល់ការជម្រាបសួរសហគមន៍។ Script គូសចំណាំឱ្យ ពេលអ្នកធ្វើរួច។

### អ្វីដែលវាអាចធ្វើ

- **បញ្ហា៖** ពិនិត្យ 20 យ៉ាង ដូចជាផ្លូវមិនទាន់ភ្ជាប់ ការបត់ត្រូវបានបិទ ផ្លូវត្រួតគ្នា ឬឈ្មោះសរសេរកាត់។ ចុច **បន្ទាប់** ដើម្បីមើលម្ដងមួយ។
- **កែផ្លូវ៖** ដាក់ឈ្មោះអង់គ្លេស និងខ្មែរ ប្ដូរប្រភេទ ល្បឿន និងផ្ទៃផ្លូវ កាត់ផ្លូវ ឬបំបែកជាផ្លូវឯកទិសពីរ។ អ្នកឃើញការប្ដូរសិន ទើបបញ្ជាក់។
- **ស្ពាន៖** មើលកម្ពស់ផ្លូវ និងផ្លូវដែលឆ្លងកាត់ ដំឡើងផ្លូវខាងលើមួយកម្រិត និងដាក់ឈ្មោះផ្លូវការរបស់ស្ពាន។ ឈ្មោះផ្លូវនៅជាឈ្មោះចម្បង។
- **ពណ៌៖** បង្ហាញផ្លូវដែលមានបញ្ហា គ្មានឈ្មោះ គ្មានឈ្មោះខ្មែរ គ្មានល្បឿនកំណត់ ផ្លូវទាល់ ផ្លូវដី ឬសោខ្ពស់ជាងកម្រិតអ្នក។
- **សំណើ៖** ពិនិត្យខ្លួនឯងមុនរក្សាទុក ប្រាប់ក្រុមពេលធ្វើខុស សរសេរសារប្រាប់អ្នកពិនិត្យ និងមើលសំណើដែលរង់ចាំក្នុងតំបន់នេះ។
- **រៀន៖** មេរៀនខ្លីៗ 15 ពាក្យក្នុងកម្មវិធី 43 ច្បាប់ល្បឿនកម្ពុជា និងគ្រាប់ចុចងាយៗ។ ស្វែងរកបានជាខ្មែរ ឬអង់គ្លេស។

### គ្រាប់ចុច

| Windows | Mac | ធ្វើអ្វី |
| --- | --- | --- |
| Ctrl + S | ⌘ Cmd + S | រក្សាទុក (គ្រាប់ចុចរបស់ Waze) |
| Ctrl + Z | ⌘ Cmd + Z | ត្រឡប់វិញ (គ្រាប់ចុចរបស់ Waze) |
| Alt + K | ⌥ Option + K | បើក ឬបិទ ពិនិត្យផ្លូវ |
| Alt + J | ⌥ Option + J | បញ្ហាបន្ទាប់ |
| Alt + Shift + J | ⌥ Option + Shift + J | បញ្ហាមុន |
| Alt + N | ⌥ Option + N | ដាក់ None លើផ្លូវដែលបានជ្រើសរើស |
| Alt + C | ⌥ Option + C | កាត់ផ្លូវ |

លើ Mac គ្រាប់ចុច Alt ឈ្មោះថា **Option (⌥)**។ បើគ្រាប់ចុចណាមួយត្រូវបានប្រើដោយ Script ផ្សេង ពិនិត្យផ្លូវប្រាប់អ្នក ហើយប៊ូតុងនៅតែប្រើបាន។

### ត្រូវការជំនួយ?

- **ផ្លូវចាក់សោ៖** ជ្រើសរើសផ្លូវ រួចចុច **ចម្លងសារសុំបើកសោ**។
- **មិនប្រាកដអំពីបញ្ហាមួយ៖** ចុច **ចម្លងសារសុំជំនួយ**។
- បិទភ្ជាប់សារនោះក្នុងវេទិកា Waze កម្ពុជា។ Script មិនផ្ញើវាជំនួសអ្នកទេ។

## English

### Install

1. Add Tampermonkey to Chrome, Edge or Firefox on a computer.
2. In Chrome or Edge, right-click the Tampermonkey icon (on a Mac: hold Control and click, or click with two fingers), choose **Manage Extension** and turn on **Allow User Scripts**.
3. Open [Road Check on Greasy Fork](https://greasyfork.org/scripts/612731) and press the install button.
4. Reload the Waze Map Editor. The **ពិនិត្យផ្លូវ** button appears above the map. Press **EN** for English.

If you used an older version, your settings stay as they were.

To install by hand, create a new script in Tampermonkey, delete everything there, paste the text of `road-check.user.js` and press Ctrl + S. On a Mac, paste with ⌘ Cmd + V and save with ⌘ Cmd + S.

### How a change works

1. Select one road and press a button. Nothing changes yet.
2. Read what it is now and what it will be, any warnings, and who edited the road last. The road has a pink line on the map.
3. Press **Make this change** or **Cancel**.
4. Look at the result, then save it yourself: **Ctrl + S** on Windows, **⌘ Cmd + S** on a Mac. Wait until Waze says it is saved before you go on.

### New in version 4.5: bridges

Select a road and open the **Edit** tab. The **Bridge** part:

- shows the height (Elevation) of the road, and every road that crosses it with no junction
- raises the road on top by one level, after you confirm. The roads below stay as they are. When roads on several levels meet, it leaves the height to you
- adds the official name of the bridge. A road that has a name keeps it as the main name, and the bridge's name becomes an alternate name. A road with no name gets the bridge's name as its main name
- says which roads its ends are joined to, so that you can see a join that shouldn't be there

**Colors** can show bridges and tunnels, and dates are in Khmer in the Khmer view.

The script can't know that a road is a bridge, which road is on top, or what the bridge is called. That stays with you.

### New in version 4.4: care first

- Each change is shown first, and nothing changes until you confirm. If you select another road, the question closes.
- The script reads the road again before and after. If the road changed in between, it does nothing. If the result isn't what it showed, it takes back its own steps, and if it can't, it stops and tells you not to save.
- It reminds you to save after 5 unsaved edits. With 10, its own buttons wait until you have saved. Practice mode has no limit.
- When Waze couldn't save, a message stays on every tab.
- **Review** has a self-check with four questions before you save. New edits clear the ticks.
- **Made a mistake? Tell the team soon** writes a message with the link and what you changed. You copy and send it yourself.
- **My work** shows the saves you checked first and the mistakes you reported. The goals for numbers and the days in a row are gone.
- Turns are opened for one road at one junction, only where a car can drive. A cut or a split keeps the turns as they were. It refuses a road with house numbers, restrictions or closures.
- It doesn't change the type of highways, freeways and ramps.
- Mac users see the Mac keys, and the Option keys work.
- A new lesson about the editor's own layers.
- The Schools tab is out for now. See below.

**Why the Schools tab is out:** Waze asks scripts to use only the sources on its [list of map data sources](https://support.google.com/waze/answer/12075833). The school list comes from the Ministry of Education, with places found through OpenStreetMap, and that list doesn't name them for Cambodia. Answers you already saved stay in your browser. The list waits in the `waiting` folder, and `node waiting/put-schools-back.cjs` puts the tab back once it is accepted.

### New in version 4

- Name a road in English and Khmer from one place, with ideas for both.
- Go through problems one by one with **Next**, or Alt + J.
- 12 new checks, such as roads on top of each other, one-way roads with no way out, shortened names and speeds above Cambodian law.
- A last look before you save, and a note for the reviewer in both languages.
- Ready-to-paste requests for unlocking a road or getting help.
- First steps, 14 lessons, 43 editor words and Cambodian speed rules, with search.
- Cut a road at a click, or split a two-way road into two one-way roads.
- Three text sizes.

### What it checks

| Check | Rule |
| --- | --- |
| Road isn't joined | A free end within 15 m of another road (5 to 30 m in Settings) |
| Road stands alone | Neither end is joined |
| One-way road with no way in or out | Cars get in but not out, or can't get in |
| All turns are blocked | No turn in or out at a junction |
| Direction isn't set | Neither two-way nor one-way |
| Roads cross without a junction | Same elevation, no junction |
| Two roads lie on each other | They leave one junction along the same line |
| Street isn't set | No name, and None isn't chosen |
| Loop has too few parts | Fewer than 3 parts |
| Road folds back on itself | A very sharp turn back at one point |
| Road is too short | Under 5 m |
| Speed limit looks odd | Not a multiple of 5 km/h |
| Speed limit is very high | Above 90 km/h, or above 120 km/h on a freeway or ramp |
| Speed limit on one side only | A two-way road with one direction empty |
| Unusual elevation | Above 5 or below -5 |
| Khmer and English in one name | Both in the main name |
| Main name is only in Khmer | No English main name |
| Street name is shortened | Such as St. 271 |
| Extra space or hidden character | In the road name |
| Junction may not be needed | Two equal parts and no other road |

A finding is a hint, not proof of a mistake. If the road is fine, press **It's right** and it stays hidden. You can turn off any check in Settings.

### What it can change

Only after you press twice, and only one road at a time:

- set the English and Khmer names, or set Street to None
- set the road type of a small road, the speed limit or the surface
- raise a road by one level as a bridge, and add the name of the bridge
- allow the turns of one road at one junction, when all of them are off
- cut a road where you click, or cut a loop into 3 parts
- split a two-way road into two one-way roads

One press switches your own editor from mph to km/h. That is your setting, not the map.

Each change stays unsaved in the editor until you save or send it. **Undo** takes back the last change the script made, and only that one. The script never saves, never deletes a road, never works through several roads with one press, and never approves or rejects suggestions.

### What stays with you

- Whether a name, a speed or a turn is true. The script can't know that. If you aren't sure, leave it and ask.
- Edits you make with the editor's own buttons. The script counts them for its reminders, but doesn't check each one.
- Saving. If the server goes down, unsaved edits can be lost, so save a few at a time.
- Checking your own work and telling the team when something went wrong.

### Other parts

| Part | What it does |
| --- | --- |
| List | Imports places from the Telegram bot's file, Excel, CSV or Waze links, and goes through them one by one. It shows the road and lock in Waze, keeps your results, and copies a request when a road is locked above your level. The list stays in your browser |
| Colors | Shows roads with a problem, no name, no Khmer name, no speed limit, a dead end, an unpaved surface, a bridge or tunnel, or a lock above your level |
| Review | The self-check before you save, a message for the team after a mistake, a note for the reviewer, and the suggestions waiting in the area you have open |
| Learn | First steps, lessons, editor words, Cambodian rules and keys |
| My work | The saves you checked first, the mistakes you reported and your last changes, in this browser. It isn't Waze's official edit count |

### Keys

| Windows | Mac | What it does |
| --- | --- | --- |
| Alt + K | ⌥ Option + K | Open or close Road Check |
| Alt + J | ⌥ Option + J | Next problem |
| Alt + Shift + J | ⌥ Option + Shift + J | Previous problem |
| Alt + N | ⌥ Option + N | Set None on the selected road, after you confirm |
| Alt + C | ⌥ Option + C | Cut a road, after you confirm |

The editor's own keys that you need most:

| Windows | Mac | What it does |
| --- | --- | --- |
| Ctrl + S | ⌘ Cmd + S | Save |
| Ctrl + Z | ⌘ Cmd + Z | Undo |

The **Learn** tab shows the keys for the computer you are on. If another script already uses a key, Road Check leaves it alone and names it there. The buttons still work.

### Where the Cambodian rules come from

- **Speeds with no sign:** the sub-decree on vehicle speeds, 2015, Article 5. The school and expressway numbers come from other public guidance. Signs always come first.
- **Road names:** a proposal by a Cambodian editor on the Waze forum, October 2026. It isn't an official rule.
- **Lock levels:** a Cambodia community discussion in 2019. They aren't an official rule.
- **Bridges:** Waze's guides on [overpasses and bridges](https://www.waze.com/discuss/t/overpasses-underpasses-and-bridges/378600) and [bridge places](https://www.waze.com/discuss/t/bridge-places/378636) (USA), and on [elevation](https://www.waze.com/discuss/t/elevation/374744) (Belgium). The guides of other countries differ on names, and we found none for Cambodia.
- **Loops, short roads and drawing:** Wazeopedia, the Waze community's guide.

If your community decides something different, please open an issue and we'll change it.

### Privacy

It makes no network request and has no tracking. Your settings, quick buttons, steps, counts, your last 30 changes and what you marked or looked at stay in your browser. A link to a forum opens only when you press it, and moving the map or opening Street View is done by the editor itself.

### Waze's rules

You are responsible for your own edits. Follow Waze's rules and your local community's guidance. This script is not for bulk editing: it changes one road at a time, after you confirm. Waze has not reviewed or approved it. Waze's [guidelines for bulk editing scripts](https://www.waze.com/discuss/t/407412) ask authors to check with Waze staff when they aren't sure.

### Help improve it

Corrections to the Khmer are very welcome. All texts are in `ROAD_CHECK_TEXT` in `road-check.user.js`.

Tests: `node --test tests/checks.test.cjs`, and `npm i jsdom` then `node --test tests/panel.test.cjs`. With Playwright and its Chromium, `node tests/panel-in-browser.cjs` runs the same panel tests without jsdom.

The list of schools is in `waiting/schools-data.js`. `tools/make_road_schools.py` in im4tta/wazekhbot makes it.

### Thanks

To the authors of Waze Parallel Segments (J0N4S13, kid4rm90s), WME Segment Scissors (Christopher Wilkinson) and WME Validator (berestovskyy), whose scripts gave the ideas for the split, the cut and the map check. To Sovichet Tep, whose [WME Cambodia Open Data](https://greasyfork.org/scripts/612920) gave ideas for the Schools tab. This script is written from scratch and holds none of their code.

## License

MIT for the code. The list of schools in the `waiting` folder is separate: names and codes come from the Ministry of Education school list (EMIS, 2025-2026), and the points were made with OpenStreetMap data, © OpenStreetMap contributors, under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
