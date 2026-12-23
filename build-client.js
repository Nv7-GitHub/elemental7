// Builds the Elemental web client into ./dist_client
//   node build-client.js          production build
//   node build-client.js --dev    development build (source maps, no minify)
//   node build-client.js --watch  development build, rebuild on change
const fs = require('fs-extra');
const path = require('path');
const webpack = require('webpack');
const { minify } = require('html-minifier-terser');
const { compileLite, compileElemental3 } = require('./shared/pack-compile');

process.chdir(__dirname);

const watch = process.argv.includes('--watch');
const prod = !watch && !process.argv.includes('--dev');
const config = require('./webpack.config')(prod);

let version = require('./package.json').version;
if (process.env.BUILD_SUFFIX) version += '-' + process.env.BUILD_SUFFIX;

const OUT = 'dist_client';

function resolveUrl(base, rel) {
    return new URL(rel, 'http://x' + base).pathname;
}

/**
 * Compiles a workshop pack into the compact pack.json that singleplayer loads, and removes the
 * raw source files from the build so they are not deployed.
 */
function compilePack(id, json) {
    const dir = `workshop/packs/${id}`;
    const files = (json.files || []).map((f) => path.join(dir, f));
    let compiled;
    try {
        if (json.format === 'elemental3') {
            const [elements, equations] = files.map((f) => fs.readJSONSync(f));
            compiled = compileElemental3(elements, equations, json);
        } else {
            compiled = compileLite(files.map((f) => fs.readFileSync(f, 'utf8')).join('\n'), json);
        }
    } catch (error) {
        console.warn(`[build] pack ${id} could not be compiled: ${error.message}`);
        return null;
    }
    const { warnings, ...data } = compiled;
    data.id = json.id || id;
    if (json.icon) data.icon = resolveUrl(`/packs/${id}/`, json.icon);
    if (warnings.length) console.log(`[build] pack ${id}: ${warnings.slice(0, 3).join('; ')}`);
    for (const f of json.files || []) fs.removeSync(path.join(OUT, 'packs', id, f));
    fs.writeFileSync(`${OUT}/packs/${id}/pack.json`, JSON.stringify(data));
    return data;
}

async function buildStatic() {
    // Workshop themes and packs (keeps the original assets and sounds).
    const workshopManifest = { themes: [], packs: [] };
    fs.copySync('workshop', OUT + '/');
    for (const kind of ['themes', 'packs']) {
        for (const id of fs.readdirSync('workshop/' + kind)) {
            const json = fs.readJSONSync(`workshop/${kind}/${id}/elemental.json`);
            const entry = {
                url: `/${kind}/${id}`,
                id: json.id,
                name: json.name,
                author: json.author,
                description: json.description,
                icon: json.icon ? resolveUrl(`/${kind}/${id}/`, json.icon) : undefined,
            };
            if (kind === 'themes') {
                entry.contains = ['styles', 'colors', 'sounds', 'music', 'sketch'].filter((y) => y in json);
            }
            if (kind === 'packs') {
                const compiled = compilePack(id, json);
                if (compiled) {
                    entry.data = `/packs/${id}/pack.json`;
                    entry.elements = compiled.elements.length;
                }
            }
            workshopManifest[kind].push(entry);
            delete json['$schema'];
            fs.writeFileSync(`${OUT}/${kind}/${id}/elemental.json`, JSON.stringify(json));
        }
    }
    fs.writeJSONSync(OUT + '/workshop.json', workshopManifest);

    // HTML views
    for (const file of fs.readdirSync('game/views')) {
        let html = fs.readFileSync(path.join('game/views', file), 'utf8')
            .replace(/\{CURRENT_VERSION\}/g, version)
            .replace(/\{TARGET_CURRENT_VERSION\}/g, version);
        if (prod) {
            html = await minify(html, {
                caseSensitive: true,
                collapseWhitespace: true,
                conservativeCollapse: true,
                minifyCSS: true,
                minifyJS: true,
                removeComments: true,
                removeScriptTypeAttributes: true,
                removeStyleLinkTypeAttributes: true,
                useShortDoctype: true,
            });
        }
        fs.writeFileSync(path.join(OUT, file), html);
    }

    fs.copySync('res', OUT + '/');
    fs.copySync('game/pwa', OUT + '/');
    fs.copySync('node_modules/p5/lib/p5.min.js', OUT + '/p5.min.js');
    const monaco = require('./monaco-editor-files.json');
    for (const f of monaco.files) {
        fs.copySync(path.join(__dirname, monaco.base, f), path.join(OUT, 'vs', f));
    }
    fs.writeFileSync(OUT + '/version', version);
    fs.copyFileSync('changelog.md', OUT + '/changelog.md');
    fs.copyFileSync('CREDITS.md', OUT + '/credits.md');
    fs.copyFileSync('robots.txt', OUT + '/robots.txt');
}

function report(err, stats) {
    if (err) {
        console.error(err.stack || err);
        return false;
    }
    const info = stats.toJson({ all: false, errors: true, warnings: true });
    if (stats.hasErrors()) console.error(info.errors.map((e) => e.message || e).join('\n\n'));
    if (stats.hasWarnings()) console.warn(info.warnings.map((e) => e.message || e).join('\n'));
    console.log(`[build] webpack ${stats.hasErrors() ? 'FAILED' : 'ok'} in ${stats.endTime - stats.startTime}ms`);
    return !stats.hasErrors();
}

(async () => {
    fs.removeSync(OUT);
    fs.ensureDirSync(OUT);
    await buildStatic();
    if (watch) {
        webpack(config).watch({}, (err, stats) => report(err, stats));
        console.log('[build] watching for changes...');
    } else {
        const ok = await new Promise((done) => webpack(config, (err, stats) => done(report(err, stats))));
        if (!ok) process.exit(1);
        console.log(`[build] client ${version} written to ${OUT}/`);
    }
})();
