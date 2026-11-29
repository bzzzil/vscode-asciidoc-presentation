const fs = require("fs");
const path = require("path");

const source = path.join(__dirname, "..", "node_modules", "@fortawesome", "fontawesome-free");
const destination = path.join(__dirname, "..", "libs", "font-awesome");

for (const directory of [
  "css",
  "webfonts",
]) {
  const target = path.join(destination, directory);
  fs.mkdirSync(target, {
    recursive: true,
  });
  const files =
    directory === "css"
      ? [
          "all.min.css",
          "v4-shims.min.css",
        ]
      : fs.readdirSync(path.join(source, directory));
  for (const file of files) {
    fs.copyFileSync(path.join(source, directory, file), path.join(target, file));
  }
  fs.copyFileSync(path.join(source, "LICENSE.txt"), path.join(destination, "LICENSE.txt"));
}
