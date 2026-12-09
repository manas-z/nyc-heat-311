# NYC Heat 311

[Try the live explorer](https://manas-z.github.io/nyc-heat-311/) · [Evaluation questions](eval/questions.json) · [Saved results](eval/results.json)

If you file a complaint about a cold apartment, it’s natural to wonder how long similar complaints stay open. NYC publishes the records. This project turns them into a simple way to ask that question and see exactly which requests were counted.

Try **“How many heat complaints in the Bronx were still open after 7 days in January?”** The result is **1,301 of 27,176 requests (4.8%)** with no recorded closure by day seven. The app shows the borough and dates it used so you can check the answer. There’s also a filter form if you just want to explore the numbers.

Ask **“What was the longest time it took to close a complaint?”** and the answer appears directly below the question: **156 days, 1 hour, 21 minutes**, for a Manhattan request in the winter cohort.

![NYC Heat 311 showing the winter cohort, date filters, and closure metrics](docs/media/dashboard.png)

## What the data showed

For complaints opened from **December 1, 2025 through February 28, 2026**, NYC Open Data returned **202,861** HPD heat and hot-water service requests. Of those, **7,390 (3.64%)** had no recorded closure by day seven. Among the **196,011** requests closed within 30 days, the median recorded closure time was **49.3 hours**.

| Borough | Requests | Median time to recorded closure | Still open at day 7 |
| --- | ---: | ---: | ---: |
| Bronx | 70,311 | 42.2 hrs | 5.43% |
| Brooklyn | 55,441 | 62.9 hrs | 1.36% |
| Manhattan | 48,611 | 47.0 hrs | 3.91% |
| Queens | 26,382 | 60.7 hrs | 3.42% |
| Staten Island | 2,115 | 44.3 hrs | 0.76% |

The citywide total includes one request with an unspecified borough. Borough differences describe the recorded requests in this slice. They can reflect differences in reporting, the cases that were opened, and how agencies record closure.

## How a question gets answered

1. **Parse the question.** The local Qwen model classifies the borough and metric into a fixed schema. Deterministic code resolves supported date phrases or explicit dates, so a model cannot silently extend the snapshot.
2. **Query the cohort.** The app validates the borough, dates, and metric, then runs a prepared SQLite query. The model never writes or executes SQL.
3. **Show the calculation.** The answer text and chart come from the returned counts and median. The interface shows the filters so you can check what the question was interpreted to mean.

The hosted demo runs a rule-based question parser and a browser calculation against the same frozen snapshot. The local app runs the prepared SQLite query and can use either the rules or Ollama. [See the local AI example](docs/media/bronx-question.png)

## Evaluation

<!-- EVAL_START -->
| Question interpreter | Exact matches on supported questions | Unsupported questions rejected | p95 with SQL |
| --- | ---: | ---: | ---: |
| rules | 31/35 | 18/18 | 930 ms |
| qwen3.5:4b | 32/35 | 18/18 | 1301 ms |

The rules missed four conversational phrasings. The local model handled those phrasings but sometimes selected the wrong metric for a borough comparison. Both modes passed all three longest-closure questions.
<!-- EVAL_END -->

The benchmark uses 53 authored questions: 35 supported (including conversational paraphrases) and 18 unsupported. A supported question passes if **borough, start date, end date, and metric all match the label**. An unsupported question passes if the app rejects it. These are regression results for this project’s scope. They do not measure general question answering.

The automated tests check the data checksum, day-seven boundaries, weighted medians, DST conversion, browser/SQLite parity, and HTTP behavior. The baseline and local model were also exercised through the interface. [Test suite](test/project.test.mjs)

## Run it locally

Install **Node.js 24+**. The snapshot and rule-based mode require no npm dependencies, account, or API key.

```sh
git clone https://github.com/manas-z/nyc-heat-311.git
cd nyc-heat-311
npm start
```

Open [localhost:4180](http://127.0.0.1:4180). Use the example questions or apply borough and date filters. Filtered views have shareable URLs.

### Enable the LLM

Install and start [Ollama](https://ollama.com/download), then run:

```sh
ollama pull qwen3.5:4b
# macOS / Linux
HEAT_ENABLE_LLM=1 npm start
```

```powershell
# Windows PowerShell
$env:HEAT_ENABLE_LLM = '1'
npm start
```

Enable **Interpret questions with local AI** in the app. Ollama listens on localhost by default. You can override the server URL with `OLLAMA_HOST_URL` and change the model with `HEAT_MODEL`.

### Reproduce the tests and benchmark

```sh
npm test
npm run benchmark             # Rule baseline
npm run benchmark -- --llm    # Rule baseline + local model
```

Benchmarks write to `.local/results.json`. Add `--publish` to update the checked-in report. Timings include interpretation and SQL execution on the test machine. Other hardware or model versions can produce different results.

## Methodology

- **Source and scope.** [NYC 311 Service Requests from 2020 to Present](https://data.cityofnewyork.us/d/erm2-nwe9), filtered to HPD and `HEAT/HOT WATER`. The checked-in snapshot was retrieved on December 9, 2026. The date filters select when complaints were opened.
- **Closure.** `closed_date` is the agency-recorded closure date. It does not establish when heat came back on or whether the issue was fixed.
- **Follow-up.** The median uses requests with a recorded closure within 30 days. Day-seven and other checkpoint percentages use all requests in the cohort, including requests with no recorded closure by the checkpoint. The longest closure includes recorded closures after 30 days, as of the snapshot date, and omits requests without a closure date. Durations are rounded up to the next minute.
- **Refresh.** `npm run data` fetches the same winter cohort, checks the API count against unique IDs, handles NYC timestamps and DST, excludes invalid intervals, and atomically replaces the snapshot. The published data stores only counts grouped by opening day, borough, and rounded closure minutes. It excludes addresses, coordinates, and service-request IDs. NYC Open Data can revise old records, so a refresh can change the results.

Independent portfolio project using public NYC Open Data.
