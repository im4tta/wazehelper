# ពិនិត្យផ្លូវ / Road Check

An unofficial userscript for the Waze Map Editor, in Khmer and English. It finds likely mistakes on your roads and can fix one road at a time when you press a button. It never saves or sends for you.

Not made, approved or supported by Waze. Version 2.0.2 is an early version: its parts were tried in the editor's practice mode, and it still needs more testing by signed-in editors. Look over every change before you save or send it.

## ខ្មែរ

Script ក្រៅផ្លូវការសម្រាប់ Waze Map Editor។ វាស្វែងរកកន្លែងដែលអាចមានកំហុស ហើយអាចកែម្ដងមួយផ្លូវ នៅពេលអ្នកចុចប៊ូតុង។ វាមិនរក្សាទុក និងមិនផ្ញើជំនួសអ្នកឡើយ។

នេះជាកំណែដំបូង។ វាត្រូវបានសាកល្បងក្នុង practice mode ហើយនៅត្រូវការការសាកល្បងបន្ថែមដោយអ្នកកែដែលបានចូលគណនី។ សូមពិនិត្យការកែនីមួយៗ មុនរក្សាទុក ឬផ្ញើ។

### ដំឡើង

1. បន្ថែម Tampermonkey ទៅក្នុង Chrome, Edge ឬ Firefox នៅលើកុំព្យូទ័រ។
2. ក្នុង Chrome ឬ Edge សូមចុចស្ដាំលើរូប Tampermonkey ចុច **Manage Extension** រួចបើក **Allow User Scripts**។
3. បើក Tampermonkey ចុច **Create a new script** លុបអ្វីៗទាំងអស់ បិទភ្ជាប់អត្ថបទពីឯកសារ `road-check.user.js` រួចចុច Ctrl + S។
4. ផ្ទុក Waze Map Editor ឡើងវិញ។ ប៊ូតុង **ពិនិត្យផ្លូវ** បង្ហាញនៅខាងលើផែនទី។

### អ្វីដែលវាអាចធ្វើ

- **បញ្ហា៖** រកផ្លូវមិនទាន់ភ្ជាប់ ការបត់ត្រូវបានបិទ Street មិនទាន់កំណត់ និងបញ្ហាផ្សេងទៀត។
- **កែផ្លូវ៖** ប្ដូរប្រភេទ ល្បឿន និងផ្ទៃផ្លូវ លើផ្លូវមួយដែលអ្នកបានជ្រើសរើស។
- **ពណ៌៖** បង្ហាញផ្លូវគ្មានឈ្មោះ គ្មានល្បឿនកំណត់ ផ្លូវទាល់ ឬផ្លូវដី។
- **សំណើ៖** មើលសំណើដែលរង់ចាំក្នុងតំបន់នេះ ម្ដងមួយៗ។
- **មេរៀន៖** មេរៀនខ្លីៗ និងគ្រាប់ចុចងាយៗ។

## English

### Install

1. Add Tampermonkey to Chrome, Edge or Firefox on a computer.
2. In Chrome or Edge, right-click the Tampermonkey icon, choose **Manage Extension** and turn on **Allow User Scripts**.
3. Open Tampermonkey, choose **Create a new script**, delete everything there, paste the text of `road-check.user.js` and press Ctrl + S.
4. Reload the Waze Map Editor. The **ពិនិត្យផ្លូវ** button appears above the map. Press **EN** for English.

### What it checks

| Check | Rule |
| --- | --- |
| Road isn't joined | A free end within 15 m of another road (5 to 30 m in Settings) |
| Road stands alone | Neither end is joined |
| All turns are blocked | No turn in or out at a junction |
| Roads cross without a junction | Same height, no junction |
| Street isn't set | No name, and None isn't chosen |
| Loop has too few parts | Fewer than 3 parts |
| Road is too short | Under 5 m |
| Speed limit looks odd | Not a multiple of 5 km/h |

A finding is a hint, not proof of a mistake.

### What it can change

Only when you press a button, and only one road or one junction at a time:

- set Street to None
- allow all turns at a junction
- set the road type, speed limit or surface of the road you selected
- switch your own editor from mph to km/h

Each change stays unsaved in the editor until you save or send it. **Undo** takes it back. The script never draws or deletes roads, and it never approves or rejects suggestions.

### Other parts

| Part | What it does |
| --- | --- |
| Colors | Colors the roads on screen with no name, no speed limit, a dead end or an unpaved surface |
| Review | Lists the suggestions waiting in the area you have open |
| Sent today | Counts your own suggestions today. It only knows the ones you have had open in this browser |
| Guide | Short lessons in Khmer and English |
| Keys | Alt + K opens the panel, Alt + N sets None on the selected road |

### Privacy

It makes no network request and has no tracking. Your settings, quick buttons, the findings and suggestions you marked or looked at, and today's count stay in your browser.

### Waze's rules

You are responsible for your own edits. Follow Waze's rules and your local community's guidance. This script is not for bulk editing.

### Help improve it

Corrections to the Khmer are welcome. All texts are in `ROAD_CHECK_TEXT` in `road-check.user.js`.

Tests: `node --test tests/checks.test.cjs`, and `npm i jsdom` then `node --test tests/panel.test.cjs`.

## License

MIT
