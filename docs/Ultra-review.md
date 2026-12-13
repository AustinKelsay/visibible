# Classical artwork verification

The two [recorded Gemini cases](../llm/releases/v2-ultra/README.md) exercise different failure modes. Both use one Classical style reference. The second also supplies a character sheet. These development examples stay outside the public picture archive.

## Repeat the checks

Run `npm run test:ultra` with the reference snapshot and the two original JPEGs on disk. This checkout has them. A fresh clone needs the ignored folders under `evals/images/runs` for the November 10 snapshot and the V2 Ultra run.

The runner assembles each prompt from the frozen source, sends it to an in-memory Gemini fixture, and compares the native request body with the original record. That comparison covers wording, image settings, order and SHA-256 hashes of the reference images. The checker also verifies each original JPEG against both its recorded result and the returned image in the provider log. A changed request or mismatched picture fails the check. The synthetic response is never scored.

## Visual review of existing outputs

* [Genesis 1:3](../evals/images/runs/v2-ultra/images/genesis-1-3-light__classical__a1.jpg) uses a diagonal opening in the cloud cover and a reflection on the water. The high contrast makes the light legible at small size. The [style reference](../evals/images/runs/2026-11-10-lean-snapshot/references/kg2e99zh3qps4ys5tx6r0jecex8h1tfg.jpg) supplied the brushwork and palette. Its city and bridge did not leak into the creation scene.
* [Daniel 6:22](../evals/images/runs/v2-ultra/images/daniel-6-22-lions__classical__a1.jpg) retains the short grey hair, beard, ivory tunic, blue outer robe and belt pouch from [Daniel’s sheet](../evals/images/runs/2026-11-10-lean-snapshot/references/kg2575h3rz1vtstda30mkqjmn18h8g0a.jpg). The lions are still with closed mouths. The scene shows Daniel speaking to the king after his rescue. The angel is implied. The figures have sharper contours than the landscape reference. In a tight mobile crop, check whether the king above and the lions below stay visible together.

For a larger batch, keep the same reference files and prompt version for comparisons. Review the uncropped image and the reader crop alongside the verse. Look for a missing subject, a different depicted instant, transferred scenery, readable lettering, changes in costume or facial identity and inconsistent style across adjacent scenes. Use the existing blind scoring and consistency commands for a release decision.

These checks establish reproducible inputs and file identity. They cannot establish output repeatability, consistency across a chapter, or current account billing. No new provider call was made. The original authorization covered two images. An API key alone does not establish that another call will draw only from the requested Ultra subscription.
