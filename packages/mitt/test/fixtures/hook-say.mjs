// A hook for the tests: reads its input as a real hook would, then prints
// argv[3] on stdout and argv[4] on stderr and exits with the code in argv[2].
const [code = "0", stdout = "", stderr = ""] = process.argv.slice(2);

process.stdin.resume();
process.stdin.on("end", () => {
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exitCode = Number(code);
});
