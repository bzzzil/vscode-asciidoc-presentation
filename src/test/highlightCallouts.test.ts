import * as assert from "assert";
import * as ejs from "ejs";
import * as fs from "fs";
import { JSDOM } from "jsdom";
import * as path from "path";

suite("Highlight callouts", () => {
  test("preserves source callouts while highlighting and generating line steps", () => {
    const root = path.resolve(__dirname, "../..");
    const dom = new JSDOM(
      `<div class="reveal"><section>
        <pre><code class="language-javascript" data-noescape>const text = "😀 (1)"; <i class="conum" data-value="1"></i><b>(1)</b><i class="conum" data-value="12"></i><b>(12)</b>
let b = 3; <i class="conum" data-value="2"></i><b>(2)</b>
console.log(b); <i class="conum" data-value="3"></i><b>(3)</b></code></pre>
        <pre><code class="language-javascript" data-noescape data-line-numbers="1|2" data-fragment-index="0">let a = 1; <i class="conum" data-value="1"></i><b>(1)</b>
let b = 2; <i class="conum" data-value="2"></i><b>(2)</b></code></pre>
        <pre><code class="language-javascript">const text = "(1)";</code></pre>
      </section></div>`,
      {
        runScripts: "outside-only",
      },
    );

    try {
      dom.window.eval(fs.readFileSync(path.join(root, "libs/reveal.js/plugin/highlight.js"), "utf8"));
      const calloutScript = fs
        .readFileSync(path.join(root, "views/highlight-callouts.ejs"), "utf8")
        .replace(/^<script\b[^>]*>\s*/i, "")
        .replace(/\s*<\/script\b[^>]*>\s*$/i, "");
      dom.window.eval(calloutScript);
      dom.window.eval(
        `RevealHighlight().init({
          getConfig: () => ({}),
          getRevealElement: () => document.querySelector('.reveal'),
          on: () => {}
        })`,
      );

      const blocks = dom.window.document.querySelectorAll("pre code");
      assert.strictEqual(blocks.length, 4);
      const markers = (block: Element) =>
        Array.from(block.querySelectorAll("i.conum")).map((icon) => {
          assert.strictEqual(icon.nextSibling?.nodeName, "B");
          return icon.getAttribute("data-value");
        });
      assert.deepStrictEqual(markers(blocks[0]), [
        "1",
        "12",
        "2",
        "3",
      ]);
      assert.ok(blocks[0].querySelector(".hljs-keyword"));
      assert.strictEqual(blocks[0].textContent, 'const text = "😀 (1)"; (1)(12)\nlet b = 3; (2)\nconsole.log(b); (3)');
      assert.deepStrictEqual(markers(blocks[1]), [
        "1",
        "2",
      ]);
      assert.deepStrictEqual(markers(blocks[2]), [
        "1",
        "2",
      ]);
      assert.strictEqual(blocks[1].getAttribute("data-line-numbers"), "1");
      assert.strictEqual(blocks[2].getAttribute("data-line-numbers"), "2");
      assert.strictEqual(blocks[2].getAttribute("data-fragment-index"), "0");
      assert.deepStrictEqual(markers(blocks[3]), []);
      assert.strictEqual(blocks[3].textContent, 'const text = "(1)";');
    } finally {
      dom.window.close();
    }
  });

  test("loads callout preservation in both initialization paths", async () => {
    const root = path.resolve(__dirname, "../..");
    const template = fs.readFileSync(path.join(root, "views/initialize.ejs"), "utf8");
    const names = Array.from(template.matchAll(/<%[=-]\s*([A-Za-z_$][\w$]*)/g), (match) => match[1]).filter(
      (name) => name !== "include",
    );
    const defaults = Object.fromEntries(
      names.map((name) => [
        name,
        "",
      ]),
    );
    for (const isInlined of [
      false,
      true,
    ]) {
      const html = await ejs.renderFile(path.join(root, "views/initialize.ejs"), {
        ...defaults,
        isInlined,
        parallaxBackgroundImage: "",
        parallaxBackgroundSize: "",
        parallaxBackgroundHorizontal: "",
        parallaxBackgroundVertical: "",
      });
      assert.ok(html.includes("RevealHighlight().hljs.addPlugin"));
      assert.match(html, /plugins:\s*\[ Plugin\.MathJax2, RevealHighlight,/);
    }
  });
});
