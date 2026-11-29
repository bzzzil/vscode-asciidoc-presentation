const fs = require("fs");
const path = require("path");

const source = path.join(__dirname, "..", "node_modules", "font-awesome");
const destination = path.join(__dirname, "..", "libs", "font-awesome");

for (const directory of [
  "css",
  "fonts",
]) {
  const target = path.join(destination, directory);
  fs.mkdirSync(target, {
    recursive: true,
  });
  const files =
    directory === "css"
      ? [
          "font-awesome.css",
        ]
      : fs.readdirSync(path.join(source, directory));
  for (const file of files) {
    fs.copyFileSync(path.join(source, directory, file), path.join(target, file));
  }
}
