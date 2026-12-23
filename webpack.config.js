const path = require('path');
const webpack = require('webpack');

const pkg = require('./package.json');
const date = new Date();
const build_date = date.toISOString().slice(0, 16).replace('T', ' ');

let version = pkg.version;
if (process.env.BUILD_SUFFIX) version += '-' + process.env.BUILD_SUFFIX;

module.exports = (prod = false) => ({
    entry: {
        // The full game. Only loaded inside the game window (/play).
        elemental: path.resolve(__dirname, 'game/ts/index.ts'),
        // The home screen. Kept tiny so the landing page loads instantly.
        home: path.resolve(__dirname, 'game/home/home.ts'),
    },
    module: {
        rules: [
            {
                test: /\.ts$/,
                loader: 'ts-loader',
                exclude: /node_modules/,
                options: {
                    // Type errors in the legacy client should not block a build; run `npx tsc --noEmit` to see them.
                    transpileOnly: true,
                    configFile: path.resolve(__dirname, 'tsconfig.json'),
                },
            },
        ],
    },
    plugins: [
        new webpack.DefinePlugin({
            $version: JSON.stringify(version),
            $isDevDeployBranch: JSON.stringify(!prod),
            $production: JSON.stringify(prod),
            $build_date: JSON.stringify(build_date),
        }),
        // @reverse/state optionally requires react inside a try/catch; we never use it.
        new webpack.IgnorePlugin({ resourceRegExp: /^react$/ }),
    ],
    resolve: {
        extensions: ['.ts', '.js', '.json'],
        fallback: { url: false, fs: false, path: false },
    },
    output: {
        filename: '[name].js',
        chunkFilename: 'chunks/[name].[contenthash:8].js',
        publicPath: '/',
        path: path.resolve(__dirname, 'dist_client'),
    },
    performance: { hints: false },
    devtool: prod ? false : 'source-map',
    mode: prod ? 'production' : 'development',
});
