# Sprint gait analysis

Keep the tool centred on one side-on recording. Put height, upload and recording first. Keep
the video, frame controls, contact times and plots on one timeline. A selected measurement
should take the athlete to its source frame. Keep the step table and manual corrections
available independently of the AI report.

- Use the existing DM Sans face with tabular figures, normal sentence case and clear units.
  Use 400–500 for body text, 600–750 for labels and headings, 13–16 px for working text
  and 20–28 px for titles. Use a 4 px spacing rhythm, thin rules and small control radii.
- Keep the white and navy surfaces, teal actions and orange playhead or primary action.
  Keep overlays readable without covering the runner. Avoid promotional sections,
  decorative badges, repeated cards and invented sample results.
- Separate file time from capture time and landing events from model estimates.
  Show gaps and explain unreliable measurements. Never treat coverage as accuracy.
  Preserve local video processing, opt-in frame sharing and analysis without training advice.
- Check keyboard focus, touch, reduced motion and layouts at 320, 390, 768 and 1440 px.
  Inspect screenshots and test upload, recording, prescan, playback, corrections, export
  and unavailable data. Use a mock endpoint in automated tests.
- Run `node --test tools/sprint-gait-analysis.test.mjs` from the repository root.
  Keep test footage and recordings out of the repository.
