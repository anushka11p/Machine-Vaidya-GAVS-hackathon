# Machine Vaidya

![Learn the normal sound. Spot changes early. Plan the next check.](https://readme-typing-svg.demolab.com/?font=Inter&weight=600&size=19&duration=2400&pause=800&color=670626&background=F7F1EAFF&width=330&height=38&repeat=false&lines=Learn+the+normal+sound.;Spot+changes+early.;Plan+the+next+check.)

**[Open Machine Vaidya on Render](https://machine-vaidya.onrender.com/)**

Machine Vaidya helps small workshops spot changes in the sound of powerlooms, mills, pumps, and other machines before a breakdown interrupts production. The [live dashboard](https://machine-vaidya.onrender.com/) requires workshop sign-in. Contact the project team for access.

## How it works

1. **Learn normal.** Add a machine and record three normal rounds from the same position and under the same load.
2. **Listen for changes.** Check the machine on a paired phone. The app flags unusual audio for review and can queue recordings during a connection outage.
3. **Plan a repair.** Review the evidence, approve or defer an inspection, then record the mechanic's findings and capture a follow-up check.

The dashboard supports English, Hindi, and Kannada. Alerts point to changes worth checking. The workshop owner decides what action to take.

<details>
<summary>Run locally and check the project</summary>

Requires Python 3.11 or newer. Install the Python dependencies and start the server.

```sh
python -m pip install -r requirements.txt
python server.py --port 51873
```

Open [the local dashboard](http://localhost:51873/). With Node.js installed, run `npm test` for JavaScript tests and `npm run check` for JavaScript syntax checks and Python tests.

</details>

[Deployment guide](docs/deployment.md) · [Verification](docs/verification.md) · [Hackathon brief](docs/submission-context.md)
