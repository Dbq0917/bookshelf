// Local test bootstrap that only runs the in-memory SQLite dialects,
// so the suite can run without MySQL/PostgreSQL servers.
'use strict';

var Knex = require('knex');
var Bookshelf = require('../bookshelf');
var config = require('../test/integration/helpers/config');

var sqlite3 = Knex({
  client: 'sqlite3',
  connection: config.sqlite3,
  useNullAsDefault: true
});

var SQLite3 = Bookshelf(sqlite3);
var Swapped = Bookshelf(Knex({client: 'sqlite3', useNullAsDefault: true}));
Swapped.knex = sqlite3;

var databases = [SQLite3, Swapped];

global.sinon = require('sinon');
var chai = require('chai');
chai.use(require('sinon-chai'));
chai.should();
global.expect = chai.expect;

after(function() {
  return databases.map((connection) => connection.knex.destroy());
});

describe('Unit Tests', function() {
  require('../test/unit/bookshelf')();
  require('../test/unit/collection')();
  require('../test/unit/events')();
  require('../test/unit/sync')();
  require('../test/unit/model')();
});

describe('Integration Tests (SQLite only)', function() {
  var _ = require('lodash');
  _.each(databases, function(bookshelf) {
    var dialect = bookshelf.knex.client.dialect;
    describe('Dialect: ' + dialect, function() {
      this.dialect = dialect;
      before(function() {
        this.timeout(60000);
        return require('../test/integration/helpers/migration')(bookshelf).then(function() {
          return require('../test/integration/helpers/inserts')(bookshelf);
        });
      });
      require('../test/integration/model')(bookshelf);
      require('../test/integration/collection')(bookshelf);
      require('../test/integration/relations')(bookshelf);
      require('../test/integration/plugin')(bookshelf);
    });
  });
});
