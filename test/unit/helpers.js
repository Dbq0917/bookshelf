const assert = require('assert');
const Promise = require('bluebird');
const Helpers = require('../../lib/helpers');

module.exports = function() {
  describe('Helpers.fetchPage pagination contract', function() {
    describe('normalizePaginationOptions', function() {
      it('uses the documented page defaults', function() {
        assert.deepStrictEqual(Helpers.normalizePaginationOptions(), {
          style: 'page',
          allRows: false,
          page: 1,
          pageSize: 10,
          limit: 10,
          offset: 0,
          queryLimit: 10,
          queryOffset: 0,
          metadata: {page: 1, pageSize: 10}
        });
      });

      it('accepts numeric and URL string integers and derives one offset', function() {
        const normalized = Helpers.normalizePaginationOptions({page: '2', pageSize: '2'});

        assert.strictEqual(normalized.page, 2);
        assert.strictEqual(normalized.pageSize, 2);
        assert.strictEqual(normalized.limit, 2);
        assert.strictEqual(normalized.offset, 2);
        assert.strictEqual(normalized.queryLimit, 2);
        assert.strictEqual(normalized.queryOffset, 2);
        assert.deepStrictEqual(normalized.metadata, {page: 2, pageSize: 2});

        const integralText = Helpers.normalizePaginationOptions({page: '2.0', pageSize: '2e0'});
        assert.strictEqual(integralText.page, 2);
        assert.strictEqual(integralText.pageSize, 2);
      });

      it('normalizes the offset/limit style independently', function() {
        const normalized = Helpers.normalizePaginationOptions({limit: 2, offset: 2});

        assert.strictEqual(normalized.style, 'offset');
        assert.strictEqual(normalized.limit, 2);
        assert.strictEqual(normalized.offset, 2);
        assert.strictEqual(normalized.queryLimit, 2);
        assert.strictEqual(normalized.queryOffset, 2);
        assert.deepStrictEqual(normalized.metadata, {offset: 2, limit: 2});
      });

      it('treats only the exact -1 size sentinel as all rows', function() {
        const pageStyle = Helpers.normalizePaginationOptions({pageSize: -1});
        const offsetStyle = Helpers.normalizePaginationOptions({limit: -1});

        assert.strictEqual(pageStyle.allRows, true);
        assert.strictEqual(pageStyle.queryLimit, null);
        assert.strictEqual(pageStyle.queryOffset, null);
        assert.deepStrictEqual(pageStyle.metadata, {page: 1, pageSize: -1});

        assert.strictEqual(offsetStyle.allRows, true);
        assert.strictEqual(offsetStyle.queryLimit, null);
        assert.strictEqual(offsetStyle.queryOffset, null);
        assert.deepStrictEqual(offsetStyle.metadata, {offset: 0, limit: -1});
      });

      const invalidCases = [
        ['page', {page: -3}, /"page"[\s\S]*positive integer/],
        ['page', {page: '2.9'}, /"page"[\s\S]*an integer/],
        ['page', {page: 2.9}, /"page"[\s\S]*an integer/],
        ['page', {page: ''}, /"page"[\s\S]*an integer/],
        ['page', {page: null}, /"page"[\s\S]*an integer/],
        ['page', {page: 0}, /"page"[\s\S]*positive integer/],
        ['pageSize', {pageSize: -5}, /"pageSize"[\s\S]*positive integer or -1/],
        ['pageSize', {pageSize: 'abc'}, /"pageSize"[\s\S]*an integer/],
        ['pageSize', {pageSize: 0}, /"pageSize"[\s\S]*positive integer or -1/],
        ['limit', {limit: -3}, /"limit"[\s\S]*positive integer or -1/],
        ['limit', {limit: 1.5}, /"limit"[\s\S]*an integer/],
        ['offset', {offset: -1}, /"offset"[\s\S]*non-negative integer/],
        ['offset', {offset: '2.5'}, /"offset"[\s\S]*an integer/]
      ];

      invalidCases.forEach(function([parameter, options, messagePattern]) {
        it(`rejects ${parameter}=${JSON.stringify(options[parameter])} with the field named`, function() {
          assert.throws(
            () => Helpers.normalizePaginationOptions(options),
            function(error) {
              assert.ok(error instanceof Helpers.PaginationError);
              assert.strictEqual(error.parameter, parameter);
              assert.ok(messagePattern.test(error.message), error.message);
              return true;
            }
          );
        });
      });

      it('does not confuse other negative values with the -1 all-rows sentinel', function() {
        assert.throws(() => Helpers.normalizePaginationOptions({page: -1}), /"page"[\s\S]*positive integer/);
        assert.throws(() => Helpers.normalizePaginationOptions({pageSize: -3}), /"pageSize"[\s\S]*received -3/);
        assert.throws(() => Helpers.normalizePaginationOptions({limit: -2}), /"limit"[\s\S]*received -2/);
      });

      const conflictCases = [
        {page: 2, pageSize: 10, limit: 20},
        {page: 2, pageSize: 10, offset: 20},
        {page: 2, limit: 20},
        {pageSize: 10, offset: 20}
      ];

      conflictCases.forEach(function(options) {
        it(`reports conflicting pagination styles for ${JSON.stringify(options)}`, function() {
          assert.throws(
            () => Helpers.normalizePaginationOptions(options),
            function(error) {
              assert.ok(error instanceof Helpers.PaginationError);
              assert.ok(/conflict:/.test(error.message), error.message);
              assert.ok(/(page|pageSize)/.test(error.message), error.message);
              assert.ok(/(limit|offset)/.test(error.message), error.message);
              return true;
            }
          );
        });
      });

      it('rejects page=2 together with the pageSize=-1 all-rows sentinel', function() {
        assert.throws(() => Helpers.normalizePaginationOptions({page: 2, pageSize: -1}), /"page"[\s\S]*pageSize is -1/);
      });
    });

    describe('metadata arithmetic', function() {
      it('calculates page counts from the same page size used by the query', function() {
        const firstPage = Helpers.normalizePaginationOptions({page: 1, pageSize: 10});
        const secondPage = Helpers.normalizePaginationOptions({page: 2, pageSize: 10});
        const thirdPageSize = Helpers.normalizePaginationOptions({page: 1, pageSize: 3});

        assert.strictEqual(Helpers.calculatePageCount(84, firstPage), 9);
        assert.strictEqual(Helpers.calculatePageCount(79, firstPage), 8);
        assert.strictEqual(Helpers.calculatePageCount(84, secondPage), 9);
        assert.strictEqual(Helpers.calculatePageCount(84, thirdPageSize), 28);
        assert.strictEqual(Helpers.calculatePageCount(0, firstPage), 0);
      });

      it('reports one page for the legacy all-rows sentinel', function() {
        const allRows = Helpers.normalizePaginationOptions({pageSize: -1});
        assert.strictEqual(Helpers.calculatePageCount(100000, allRows), 1);
        assert.deepStrictEqual(Helpers.buildPaginationMetadata(allRows, '84'), {
          page: 1,
          pageSize: -1,
          rowCount: 84,
          pageCount: 1
        });
      });
    });

    describe('fetchPage query and response alignment', function() {
      function createContext(rowCount, pageRows) {
        const calls = [];
        const originalQueryBuilder = {clone: () => ({})};

        function createQueryBuilder(kind) {
          const queryBuilder = {
            kind,
            _statements: [],
            limitValue: undefined,
            offsetValue: undefined,
            limit(value) {
              this.limitValue = value;
              calls.push({kind, method: 'limit', value});
              return this;
            },
            offset(value) {
              this.offsetValue = value;
              calls.push({kind, method: 'offset', value});
              return this;
            },
            countDistinct(...columns) {
              this.countColumns = columns;
              calls.push({kind, method: 'countDistinct', columns});
              this.countCalled = true;
              return this;
            }
          };
          return queryBuilder;
        }

        const context = {
          model: function Customer() {},
          query() {
            return originalQueryBuilder;
          },
          clone() {
            const queryBuilder = createQueryBuilder('clone');
            const cloned = {
              query(callback) {
                callback(queryBuilder);
                return cloned;
              },
              fetch() {
                if (queryBuilder.countCalled) {
                  return Promise.resolve({
                    length: 1,
                    models: [{attributes: {count: rowCount}}]
                  });
                }
                const rows = pageRows.slice();
                return Promise.resolve(rows);
              }
            };
            cloned.queryBuilder = queryBuilder;
            return cloned;
          }
        };

        context.model.prototype.tableName = 'customers';
        context.model.prototype.idAttribute = 'id';
        return {context, calls};
      }

      it('uses normalized page values for SQL and returns matching metadata', function() {
        const {context, calls} = createContext(84, [{id: 21}, {id: 22}]);

        return Helpers.fetchPage.call(context, {page: 2, pageSize: 10}).then(function(results) {
          const pageCall = calls.find((call) => call.method === 'limit');
          const offsetCall = calls.find((call) => call.method === 'offset');
          const countCall = calls.find((call) => call.method === 'countDistinct');

          assert.strictEqual(pageCall.value, 10);
          assert.strictEqual(offsetCall.value, 10);
          assert.deepStrictEqual(countCall.columns, ['customers.id']);
          assert.strictEqual(results.length, 2);
          assert.deepStrictEqual(results.pagination, {
            page: 2,
            pageSize: 10,
            rowCount: 84,
            pageCount: 9
          });
        });
      });

      it('uses offset/limit values without converting them to page metadata', function() {
        const {context, calls} = createContext(4, [{id: 3}, {id: 4}]);

        return Helpers.fetchPage.call(context, {limit: 2, offset: 2}).then(function(results) {
          assert.deepStrictEqual(
            calls
              .filter((call) => call.method === 'limit' || call.method === 'offset')
              .map((call) => [call.method, call.value]),
            [
              ['limit', 2],
              ['offset', 2]
            ]
          );
          assert.deepStrictEqual(results.pagination, {offset: 2, limit: 2, rowCount: 4, pageCount: 2});
        });
      });

      it('omits SQL bounds for the legacy -1 sentinel and reports one page', function() {
        const {context, calls} = createContext(
          100000,
          Array.from({length: 10}, (_, index) => ({id: index + 1}))
        );

        return Helpers.fetchPage.call(context, {pageSize: -1}).then(function(results) {
          assert.strictEqual(
            calls.some((call) => call.method === 'limit'),
            false
          );
          assert.strictEqual(
            calls.some((call) => call.method === 'offset'),
            false
          );
          assert.strictEqual(results.length, 10);
          assert.deepStrictEqual(results.pagination, {
            page: 1,
            pageSize: -1,
            rowCount: 100000,
            pageCount: 1
          });
        });
      });

      it('returns normalized page metadata without count fields when counting is disabled', function() {
        const {context, calls} = createContext(84, [{id: 1}]);

        return Helpers.fetchPage.call(context, {page: 3, pageSize: 5, disableCount: true}).then(function(results) {
          assert.deepStrictEqual(
            calls
              .filter((call) => call.method === 'limit' || call.method === 'offset')
              .map((call) => [call.method, call.value]),
            [
              ['limit', 5],
              ['offset', 10]
            ]
          );
          assert.deepStrictEqual(results.pagination, {page: 3, pageSize: 5});
          assert.strictEqual(results.pagination.rowCount, undefined);
          assert.strictEqual(results.pagination.pageCount, undefined);
        });
      });

      it('fails before issuing any query for invalid pagination input', function() {
        const {context, calls} = createContext(84, []);

        assert.throws(() => Helpers.fetchPage.call(context, {pageSize: -5}), /"pageSize"/);
        assert.strictEqual(calls.length, 0);
      });
    });
  });
};
