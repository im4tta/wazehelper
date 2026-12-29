# ពិនិត្យផ្លូវ / Road Check

An unofficial helper for the Waze Map Editor, in Khmer and English. It helps Khmer map editors find road mistakes, fix one road at a time, write road names properly and learn step by step. It never saves or sends for you.

Not made, approved or supported by Waze.

**About version 4.3.0:** every check and button passes automatic tests in a stand-in for the editor. The new parts still need more use by signed-in editors in the real one, so try them in practice mode first and look over every change before you save or send it.

## ខ្មែរ

ជំនួយក្រៅផ្លូវការសម្រាប់ Waze Map Editor។ វាជួយអ្នករកកំហុសលើផ្លូវ កែម្ដងមួយផ្លូវ ដាក់ឈ្មោះផ្លូវឱ្យត្រឹមត្រូវ និងរៀនម្ដងមួយជំហាន។ វាមិនរក្សាទុក និងមិនផ្ញើជំនួសអ្នកឡើយ។

**អំពីកំណែ 4.3.0៖** ការពិនិត្យ និងប៊ូតុងទាំងអស់បានឆ្លងកាត់ការសាកល្បងស្វ័យប្រវត្តិ ក្នុងកម្មវិធីសាកល្បងដែលធ្វើត្រាប់តាមកម្មវិធីពិត។ មុខងារថ្មីៗនៅត្រូវការការសាកល្បងបន្ថែមក្នុងកម្មវិធីពិត។ សូមសាកវាក្នុង Practice mode មុនសិន ហើយពិនិត្យការកែនីមួយៗ មុនរក្សាទុក ឬផ្ញើ។

### ដំឡើង

1. បន្ថែម Tampermonkey ទៅក្នុង Chrome, Edge ឬ Firefox នៅលើកុំព្យូទ័រ។
2. ក្នុង Chrome ឬ Edge សូមចុចស្ដាំលើរូប Tampermonkey ចុច **Manage Extension** រួចបើក **Allow User Scripts**។
3. បើក [Road Check លើ Greasy Fork](https://greasyfork.org/scripts/612731) រួចចុចប៊ូតុងដំឡើង។
4. ផ្ទុក Waze Map Editor ឡើងវិញ។ ប៊ូតុង **ពិនិត្យផ្លូវ** បង្ហាញនៅខាងលើផែនទី។

បើអ្នកធ្លាប់ប្រើកំណែចាស់ ការកំណត់របស់អ្នកនៅដដែល។

### ទើបចាប់ផ្ដើម?

បើកផ្ទាំង **រៀន**។ មាន 9 ជំហាន ពីការសាកល្បងដំបូង ដល់ការជម្រាបសួរសហគមន៍។ Script គូសចំណាំឱ្យ ពេលអ្នកធ្វើរួច។

### អ្វីដែលវាអាចធ្វើ

- **បញ្ហា៖** ពិនិត្យ 20 យ៉ាង ដូចជាផ្លូវមិនទាន់ភ្ជាប់ ការបត់ត្រូវបានបិទ ផ្លូវត្រួតគ្នា ឬឈ្មោះសរសេរកាត់។ ចុច **បន្ទាប់** ដើម្បីមើលម្ដងមួយ។
- **កែផ្លូវ៖** ដាក់ឈ្មោះអង់គ្លេស និងខ្មែរ ប្ដូរប្រភេទ ល្បឿន និងផ្ទៃផ្លូវ កាត់ផ្លូវ ឬបំបែកជាផ្លូវឯកទិសពីរ។
- **សាលា៖** សាលារដ្ឋ 242 កន្លែងជាប់ផ្លូវជាតិ។ មើលម្ដងមួយ មើលអ្វីដែល Waze មានរួចហើយ កត់ត្រាស្លាក និងល្បឿន រួចចម្លងសារសុំ School Zone។ បញ្ជីនេះមិនបញ្ជាក់ថាមានតំបន់សាលាទេ។
- **សាលា 5 នៅភ្នំពេញ៖** ពិនិត្យម្ដងមួយទិស៖ ភស្តុតាង ស្លាក ល្បឿន ម៉ោង កន្លែងចាប់ផ្ដើម និងបញ្ចប់។ អ្វីដែលប្រភពនិយាយ បង្ហាញដាច់ដោយឡែក ហើយមិនទាន់ផ្ទៀងផ្ទាត់ទេ។
- **ពណ៌៖** បង្ហាញផ្លូវដែលមានបញ្ហា គ្មានឈ្មោះ គ្មានឈ្មោះខ្មែរ គ្មានល្បឿនកំណត់ ផ្លូវទាល់ ផ្លូវដី ឬសោខ្ពស់ជាងកម្រិតអ្នក។
- **សំណើ៖** ពិនិត្យម្ដងទៀតមុនរក្សាទុក សរសេរសារប្រាប់អ្នកពិនិត្យ និងមើលសំណើដែលរង់ចាំក្នុងតំបន់នេះ។
- **រៀន៖** មេរៀនខ្លីៗ 14 ពាក្យក្នុងកម្មវិធី 43 ច្បាប់ល្បឿនកម្ពុជា និងគ្រាប់ចុចងាយៗ។ ស្វែងរកបានជាខ្មែរ ឬអង់គ្លេស។

### ត្រូវការជំនួយ?

- **ផ្លូវចាក់សោ៖** ជ្រើសរើសផ្លូវ រួចចុច **ចម្លងសារសុំបើកសោ**។
- **មិនប្រាកដអំពីបញ្ហាមួយ៖** ចុច **ចម្លងសារសុំជំនួយ**។
- បិទភ្ជាប់សារនោះក្នុងវេទិកា Waze កម្ពុជា។ Script មិនផ្ញើវាជំនួសអ្នកទេ។

## English

### Install

1. Add Tampermonkey to Chrome, Edge or Firefox on a computer.
2. In Chrome or Edge, right-click the Tampermonkey icon, choose **Manage Extension** and turn on **Allow User Scripts**.
3. Open [Road Check on Greasy Fork](https://greasyfork.org/scripts/612731) and press the install button.
4. Reload the Waze Map Editor. The **ពិនិត្យផ្លូវ** button appears above the map. Press **EN** for English.

If you used an older version, your settings stay as they were.

To install by hand, create a new script in Tampermonkey, delete everything there, paste the text of `road-check.user.js` and press Ctrl + S.

### New in version 4.2: five schools in Phnom Penh

In the Schools tab, **Phnom Penh (5)** has five schools to check one direction at a time.

- What sources say is shown apart, marked as not verified, with the page of the report and what is still unclear.
- For each direction you record the evidence (seen on site, or from a picture), its day, the sign, speed, hours, start and end.
- The request holds only what was seen on site. A direction that is known only from a picture is written as not checked.
- The rough point of a school is only for finding it. It is refused as a start or an end.
- Your records can be copied into a spreadsheet, one line for each direction.

### New in version 4.1: Schools

- 242 public school grounds beside national roads, one at a time with **Next**, or nearest to the map first. Filter by road, province, words, or only the ones you haven't checked.
- For each school: both names to copy, the map, Street View, and the school places and school zones that the editor has loaded nearby. It only reads these.
- Record whether there is a school zone sign, its speed, where it is and a note. With a sign, a speed and a place, you can copy a School Zone request in Khmer and English for the forum.
- Show all the schools on the map, from the tab or from the editor's own list of layers. It is off until you turn it on. Press a dot to open its card.
- Copy your answers into a spreadsheet: one line for each school, in list order.

The list never says that a school zone or a 30 limit exists. Its points are rough and only open the right spot, so the script doesn't accept them as the place of a sign. The editor's SDK can't add a school zone, so an editor with the right level does that by hand.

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

Only when you press a button, and only one road or one junction at a time:

- set the English and Khmer names, or set Street to None
- set the road type, speed limit or surface
- allow all turns at a junction
- cut a road where you click, or cut a loop into 3 parts
- split a two-way road into two one-way roads
- switch your own editor from mph to km/h

Each change stays unsaved in the editor until you save or send it. **Undo** takes it back. The script never deletes a road, never works through several roads with one press, and never approves or rejects suggestions.

### Other parts

| Part | What it does |
| --- | --- |
| List | Imports places from the Telegram bot's file, Excel, CSV or Waze links, and goes through them one by one. It shows the road and lock in Waze, keeps your results, and copies a request when a road is locked above your level. The list stays in your browser |
| Schools | Public schools beside national roads to check, what Waze already has there, and a request to copy |
| Colors | Shows roads with a problem, no name, no Khmer name, no speed limit, a dead end, an unpaved surface or a lock above your level |
| Review | A last look before you save, a note for the reviewer, and the suggestions waiting in the area you have open |
| Learn | First steps, lessons, editor words, Cambodian rules and keys |
| My work | Counts the roads you saved with the script on, in this browser. It isn't Waze's official edit count |

### Keys

| Key | What it does |
| --- | --- |
| Alt + K | Open or close Road Check |
| Alt + J | Next problem |
| Alt + Shift + J | Previous problem |
| Alt + N | Set None on the selected road |
| Alt + C | Cut a road |

### Where the Cambodian rules come from

- **Speeds with no sign:** the sub-decree on vehicle speeds, 2015, Article 5. The school and expressway numbers come from other public guidance. Signs always come first.
- **Road names:** a proposal by a Cambodian editor on the Waze forum, October 2026. It isn't an official rule.
- **Lock levels:** a Cambodia community discussion in 2019. They aren't an official rule.
- **Loops, short roads and drawing:** Wazeopedia, the Waze community's guide.

If your community decides something different, please open an issue and we'll change it.

### Privacy

It makes no network request and has no tracking. Your settings, quick buttons, steps, counts and what you marked or looked at, and your answers about schools, stay in your browser. A link to a forum opens only when you press it, and moving the map or opening Street View is done by the editor itself.

### Waze's rules

You are responsible for your own edits. Follow Waze's rules and your local community's guidance. This script is not for bulk editing.

### Help improve it

Corrections to the Khmer are very welcome. All texts are in `ROAD_CHECK_TEXT` in `road-check.user.js`.

Tests: `node --test tests/checks.test.cjs`, and `npm i jsdom` then `node --test tests/panel.test.cjs`. With Playwright and its Chromium, `node tests/panel-in-browser.cjs` runs the same panel tests without jsdom.

The list of schools sits between `SCHOOLS START` and `SCHOOLS END`. `tools/make_road_schools.py` in im4tta/wazekhbot makes it, so both projects hold the same list. The five Phnom Penh schools sit between `PHNOM PENH START` and `PHNOM PENH END`, copied by `tools/copy_phnompenh.mjs` in the same project.

### Thanks

To the authors of Waze Parallel Segments (J0N4S13, kid4rm90s), WME Segment Scissors (Christopher Wilkinson) and WME Validator (berestovskyy), whose scripts gave the ideas for the split, the cut and the map check. To Sovichet Tep, whose [WME Cambodia Open Data](https://greasyfork.org/scripts/612920) gave ideas for the Schools tab: look there for live open data layers. This script is written from scratch and holds none of their code.

## License

MIT for the code. The list of schools is separate: names and codes come from the Ministry of Education school list (EMIS, 2025-2026), and the points were made with OpenStreetMap data, © OpenStreetMap contributors, under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
