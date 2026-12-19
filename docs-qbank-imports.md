# Import Step 1 questions

Open **Admin → Import questions**. Upload a CSV or ZIP, preview each answer and explanation against your source, then save as drafts. Select the verified drafts in the Question Bank and publish them.

Use the existing CSV template for text-only questions. The correct option is a letter from A to E. The source and rights fields are required for every item.

## ZIP with tables and images

At the ZIP root, include either:

- `questions.csv` using the existing template, plus an optional `media.json` indexed by question ID.
- `questions.json`, an array of question objects using the exact CSV field names as text keys. Put media fields directly on each object.

Add referenced PNG, JPEG or WebP files under `images/`. Include descriptive image alt text. The archive and its contents are limited to 24 MB total, with a 4 MB limit per image.

For a CSV question with ID `biostats-001` and four options, an example `media.json` is:

```json
{
  "biostats-001": {
    "subject": "Biostatistics",
    "system": "Multisystem",
    "sourcePage": "3",
    "questionImage": {"file": "images/stem.png", "alt": "Diagram of the screening study"},
    "optionImages": [null, {"file": "images/option-b.png", "alt": "Diagram for option B"}, null, null],
    "explanationImage": {"file": "images/explanation.png", "alt": "Diagram showing the sensitivity denominator"},
    "questionTable": {
      "headers": ["Result", "Number"],
      "rows": [["True positive", "8"], ["False negative", "2"]]
    }
  }
}
```

All media fields are optional. Add one element per option in `optionImages`, using `null` for options without a figure. `explanationTable` uses the same structure as `questionTable`. Enter only source-verified answers. Images and tables remain attached to the question after publication and in saved test sessions.
