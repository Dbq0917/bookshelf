// Micro-benchmark for the row -> instance hydration hot paths.
// Run with: node scripts/bench-hydrate.js
'use strict';

const Knex = require('knex');
const Bookshelf = require('../bookshelf');

const knex = Knex({client: 'sqlite3', connection: {filename: ':memory:'}, useNullAsDefault: true});
const bookshelf = Bookshelf(knex);

const Author = bookshelf.model('BenchAuthor', {
  tableName: 'bench_authors',
  site() {
    return this.belongsTo('BenchSite', 'site_id');
  },
  posts() {
    return this.hasMany('BenchPost', 'author_id');
  }
});

const Site = bookshelf.model('BenchSite', {
  tableName: 'bench_sites',
  authors() {
    return this.hasMany('BenchAuthor', 'site_id');
  }
});

const Post = bookshelf.model('BenchPost', {
  tableName: 'bench_posts',
  author() {
    return this.belongsTo('BenchAuthor', 'author_id');
  }
});

const SITE_ROWS = 500;
const AUTHORS_PER_SITE = 4;
const POSTS_PER_AUTHOR = 5;

async function seed() {
  await knex.schema.createTable('bench_sites', (t) => {
    t.increments('id');
    t.string('name');
  });
  await knex.schema.createTable('bench_authors', (t) => {
    t.increments('id');
    t.string('name');
    t.integer('site_id');
  });
  await knex.schema.createTable('bench_posts', (t) => {
    t.increments('id');
    t.string('title');
    t.integer('author_id');
  });

  const sites = [];
  for (let i = 0; i < SITE_ROWS; i++) sites.push({name: `site ${i}`});
  await knex.batchInsert('bench_sites', sites, 100);

  const authors = [];
  const posts = [];
  for (let siteId = 1; siteId <= SITE_ROWS; siteId++) {
    for (let j = 0; j < AUTHORS_PER_SITE; j++) {
      authors.push({name: `author ${siteId}-${j}`, site_id: siteId});
      const authorId = (siteId - 1) * AUTHORS_PER_SITE + j + 1;
      for (let k = 0; k < POSTS_PER_AUTHOR; k++) {
        posts.push({title: `post ${authorId}-${k}`, author_id: authorId});
      }
    }
  }
  await knex.batchInsert('bench_authors', authors, 100);
  await knex.batchInsert('bench_posts', posts, 100);
}

async function bench(label, runs, fn) {
  // Warm up (JIT, caches, bluebird scheduling).
  for (let i = 0; i < Math.min(20, runs); i++) await fn();

  const start = process.hrtime.bigint();
  for (let i = 0; i < runs; i++) await fn();
  const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
  const perRun = elapsed / runs;
  console.log(`${label.padEnd(48)} ${runs} runs  total ${elapsed.toFixed(1)}ms  ${perRun.toFixed(4)}ms/run`);
  return perRun;
}

async function main() {
  await seed();

  // Hot path 1: single model fetch (one row -> one hydrated instance).
  const singleRuns = 2000;
  const singleMs = await bench('Model.fetch() single row', singleRuns, () =>
    new Site({id: 1 + Math.floor(Math.random() * SITE_ROWS)}).fetch({require: false})
  );

  // Hot path 1b: single model fetch with a relation.
  const singleEagerMs = await bench('Model.fetch() with hasMany relation', singleRuns, () =>
    new Site({id: 1 + Math.floor(Math.random() * SITE_ROWS)}).fetch({
      require: false,
      withRelated: ['authors']
    })
  );

  // Hot path 2: collection fetch with large eager load (hundreds of related rows).
  const collectionRuns = 100;
  const collectionMs = await bench('Collection.fetch() 500 rows', collectionRuns, () => Site.collection().fetch());

  const eagerMs = await bench('Collection.fetch() withRelated authors.posts', collectionRuns, () =>
    Site.collection().fetch({withRelated: ['authors.posts']})
  );

  // Three withRelated spellings must produce identical output.
  const arrayForm = await Site.collection().fetch({withRelated: ['authors.posts']});
  const mapForm = await Site.collection().fetch({withRelated: [{'authors.posts': () => {}}]});
  const dotForm = await Site.collection().fetch({withRelated: ['authors.posts']});
  const same =
    JSON.stringify(arrayForm.toJSON()) === JSON.stringify(mapForm.toJSON()) &&
    JSON.stringify(arrayForm.toJSON()) === JSON.stringify(dotForm.toJSON());
  console.log(`\nwithRelated spellings identical: ${same}`);
  console.log(
    `eager rows per run: ${SITE_ROWS * AUTHORS_PER_SITE} authors, ${SITE_ROWS *
      AUTHORS_PER_SITE *
      POSTS_PER_AUTHOR} posts`
  );

  // Machine-readable summary line for diffing.
  console.log(
    `\nSUMMARY single=${singleMs.toFixed(5)} singleEager=${singleEagerMs.toFixed(5)} ` +
      `collection=${collectionMs.toFixed(5)} eager=${eagerMs.toFixed(5)}`
  );

  await knex.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
