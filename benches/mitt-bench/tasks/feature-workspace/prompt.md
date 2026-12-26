This workspace has two packages: packages/units and packages/report (which imports units by relative path).
1. Add and export formatDuration(ms) in packages/units/src/index.js: the duration as hours, minutes and whole seconds (milliseconds rounded down), written like "1h 2m 3s", leaving out parts that are zero (60000 is "1m", 3600000 is "1h"), and "0s" for anything under a second.
2. In packages/report, renderReport must write each entry's duration with formatDuration instead of "<ms>ms", and end with a line "total: <formatDuration of the summed ms>" (an empty list gives just "total: 0s").
Update and add tests in both packages. All tests must pass.
