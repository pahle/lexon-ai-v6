import CopyWebpackPlugin from 'copy-webpack-plugin';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

export default {
  mode: 'production',
  target: 'web',
  devtool: false,
  entry: {
    taskpane: './src/taskpane/index.tsx',
    'dialog-callback': './src/dialog/index.ts',
  },
  output: {
    path: resolve(root, 'dist'),
    filename: '[name].js',
    clean: true,
    publicPath: '',
    environment: {
      arrowFunction: true,
      module: false,
    },
  },
  resolve: {
    extensions: ['.tsx', '.ts', '.js'],
    // TypeScript NodeNext sources import sibling files with .js specifiers
    // that webpack must map back onto the .ts/.tsx inputs.
    extensionAlias: {
      '.js': ['.ts', '.tsx', '.js'],
    },
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: [
          {
            loader: 'ts-loader',
            options: {
              configFile: resolve(root, 'tsconfig.build.json'),
              transpileOnly: false,
            },
          },
        ],
        exclude: /node_modules/,
      },
    ],
  },
  plugins: [
    new CopyWebpackPlugin({
      patterns: [{ from: 'public', to: '.', noErrorOnMissing: false }],
    }),
  ],
};
