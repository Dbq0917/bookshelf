/* eslint no-console: 0 */

// Helpers
// ---------------

const _ = require('lodash');
const Promise = require('bluebird');
const Model = require('./base/model');

const ALL_ROWS = -1;
const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 10;
const DEFAULT_OFFSET = 0;

class PaginationError extends Error {
  constructor(message, parameter) {
    super(message);
    this.name = 'PaginationError';
    this.code = 'INVALID_PAGINATION_PARAMETER';
    if (parameter) this.parameter = parameter;
  }
}

function formatPaginationValue(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return String(value);
  try {
    return JSON.stringify(value);
  } catch (error) {
    return String(value);
  }
}

function paginationError(parameter, expected, value, hint) {
  let message = `Invalid pagination option "${parameter}": expected ${expected}, received ${formatPaginationValue(
    value
  )}.`;
  if (hint) message += ` ${hint}`;
  return new PaginationError(message, parameter);
}

function hasPaginationOption(options, name) {
  return Object.prototype.hasOwnProperty.call(options, name) && options[name] !== undefined;
}

function parsePaginationInteger(value, parameter) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw paginationError(parameter, 'an integer', value);
    }
    if (!Number.isInteger(value)) {
      throw paginationError(parameter, 'an integer', value, 'Fractional values are not truncated.');
    }
    if (!Number.isSafeInteger(value)) {
      throw paginationError(parameter, 'a safe integer', value);
    }
    return value;
  }

  if (typeof value === 'string') {
    const normalizedValue = value.trim();
    if (normalizedValue === '') {
      throw paginationError(parameter, 'an integer', value);
    }

    const parsedValue = Number(normalizedValue);
    if (!Number.isFinite(parsedValue)) {
      throw paginationError(parameter, 'an integer', value);
    }
    if (!Number.isInteger(parsedValue)) {
      throw paginationError(parameter, 'an integer', value, 'Fractional values are not truncated.');
    }
    if (!Number.isSafeInteger(parsedValue)) {
      throw paginationError(parameter, 'a safe integer', value);
    }
    return parsedValue;
  }

  throw paginationError(parameter, 'an integer', value);
}

function parsePositivePaginationInteger(value, parameter, allowAllRows) {
  const parsedValue = parsePaginationInteger(value, parameter);

  if (parsedValue === ALL_ROWS && allowAllRows) return ALL_ROWS;

  if (parsedValue < 1) {
    const expected = allowAllRows ? 'a positive integer or -1 to request all rows' : 'a positive integer';
    throw paginationError(parameter, expected, value);
  }

  return parsedValue;
}

function parseNonNegativePaginationInteger(value, parameter) {
  const parsedValue = parsePaginationInteger(value, parameter);

  if (parsedValue < 0) {
    throw paginationError(parameter, 'a non-negative integer', value);
  }

  return parsedValue;
}

function throwPaginationStyleConflict(pageKeys, offsetKeys) {
  const pageStyle = pageKeys.map((key) => `"${key}"`).join(' and ');
  const offsetStyle = offsetKeys.map((key) => `"${key}"`).join(' and ');
  throw new PaginationError(
    `Pagination options conflict: ${pageStyle} (page style) cannot be used together with ${offsetStyle} ` +
      '(offset/limit style). Provide either {page, pageSize} or {limit, offset}, not both.'
  );
}

function normalizePaginationOptions(options) {
  const source = options === undefined || options === null ? {} : options;

  if (typeof source !== 'object' || Array.isArray(source)) {
    throw new PaginationError('Pagination options must be an object.', 'options');
  }

  const pageStyleKeys = ['page', 'pageSize'].filter((key) => hasPaginationOption(source, key));
  const offsetStyleKeys = ['limit', 'offset'].filter((key) => hasPaginationOption(source, key));

  if (pageStyleKeys.length > 0 && offsetStyleKeys.length > 0) {
    throwPaginationStyleConflict(pageStyleKeys, offsetStyleKeys);
  }

  if (offsetStyleKeys.length > 0) {
    const limit = hasPaginationOption(source, 'limit')
      ? parsePositivePaginationInteger(source.limit, 'limit', true)
      : DEFAULT_PAGE_SIZE;
    const offset = hasPaginationOption(source, 'offset')
      ? parseNonNegativePaginationInteger(source.offset, 'offset')
      : DEFAULT_OFFSET;
    const allRows = limit === ALL_ROWS;

    return {
      style: 'offset',
      allRows,
      limit,
      offset,
      queryLimit: allRows ? null : limit,
      queryOffset: allRows && offset === DEFAULT_OFFSET ? null : offset,
      metadata: {offset, limit}
    };
  }

  const pageSize = hasPaginationOption(source, 'pageSize')
    ? parsePositivePaginationInteger(source.pageSize, 'pageSize', true)
    : DEFAULT_PAGE_SIZE;
  const page = hasPaginationOption(source, 'page') ? parsePositivePaginationInteger(source.page, 'page') : DEFAULT_PAGE;
  const allRows = pageSize === ALL_ROWS;

  if (allRows && hasPaginationOption(source, 'page') && page !== DEFAULT_PAGE) {
    throw paginationError(
      'page',
      '1 when pageSize is -1 (the legacy all-rows sentinel)',
      source.page,
      'Use pageSize: -1 by itself, or use a positive pageSize with the desired page.'
    );
  }

  if (allRows) {
    return {
      style: 'page',
      allRows: true,
      page: DEFAULT_PAGE,
      pageSize: ALL_ROWS,
      limit: null,
      offset: DEFAULT_OFFSET,
      queryLimit: null,
      queryOffset: null,
      metadata: {page: DEFAULT_PAGE, pageSize: ALL_ROWS}
    };
  }

  const offset = pageSize * (page - 1);

  return {
    style: 'page',
    allRows: false,
    page,
    pageSize,
    limit: pageSize,
    offset,
    queryLimit: pageSize,
    queryOffset: offset,
    metadata: {page, pageSize}
  };
}

function parseRowCount(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  }

  if (typeof value === 'string') {
    const normalizedValue = value.trim();
    if (!/^\d+$/.test(normalizedValue)) return undefined;
    const parsedValue = Number(normalizedValue);
    return Number.isSafeInteger(parsedValue) ? parsedValue : undefined;
  }

  return undefined;
}

function extractRowCount(result) {
  if (!result || result.length !== 1 || !result.models || result.models.length !== 1) return undefined;

  const attributes = result.models[0].attributes || {};
  const keys = Object.keys(attributes);
  if (keys.length === 1) return parseRowCount(attributes[keys[0]]);

  const countKey = keys.find((key) => /count/i.test(key));
  if (countKey) return parseRowCount(attributes[countKey]);

  const numericValue = keys.map((key) => attributes[key]).find((value) => parseRowCount(value) !== undefined);
  return numericValue === undefined ? undefined : parseRowCount(numericValue);
}

function calculatePageCount(rowCount, pagination) {
  const total = parseRowCount(rowCount);
  if (total === undefined) return Number.NaN;
  if (pagination.allRows) return total === 0 ? 0 : 1;

  const pageSize = pagination.style === 'page' ? pagination.pageSize : pagination.limit;
  return Math.ceil(total / pageSize);
}

function buildPaginationMetadata(pagination, rowCount) {
  const metadata = Object.assign({}, pagination.metadata);
  const normalizedRowCount = parseRowCount(rowCount);
  if (normalizedRowCount !== undefined) metadata.rowCount = normalizedRowCount;
  metadata.pageCount = calculatePageCount(metadata.rowCount, pagination);
  return metadata;
}

module.exports = {
  // This is used by both Model and Collection methods to paginate the results.
  fetchPage(options) {
    const isModel = this instanceof Model;
    const rawOptions = options || {};
    const pagination = normalizePaginationOptions(options);
    const metadata = pagination.metadata;
    const fetchOptions = _.omit(rawOptions, ['page', 'pageSize', 'limit', 'offset']);
    const countOptions = _.omit(fetchOptions, ['require', 'columns', 'withRelated', 'lock']);
    const fetchMethodName = isModel ? 'fetchAll' : 'fetch';
    const targetModel = isModel ? this.constructor : this.target || this.model;
    const tableName = targetModel.prototype.tableName;
    const idAttribute = targetModel.prototype.idAttribute || 'id';
    const targetIdColumn = [`${tableName}.${idAttribute}`];

    const paginate = () => {
      return this.clone()
        .query((qb) => {
          Object.assign(qb, this.query().clone());
          if (pagination.queryLimit !== null) qb.limit(pagination.queryLimit);
          if (pagination.queryOffset !== null) qb.offset(pagination.queryOffset);

          return null;
        })
        [fetchMethodName](fetchOptions);
    };

    if (rawOptions.disableCount) {
      return paginate().then((rows) => {
        return Object.assign(rows, {pagination: metadata});
      });
    }

    const count = () => {
      const notNeededQueries = ['orderByBasic', 'orderByRaw', 'groupByBasic', 'groupByRaw'];
      const counter = this.clone();
      const groupColumns = [];

      return counter
        .query((qb) => {
          Object.assign(qb, this.query().clone());

          // Remove grouping and ordering. Ordering is unnecessary for a count, and grouping returns the entire result
          // set. What we want instead is to use `DISTINCT`.
          _.remove(qb._statements, (statement) => {
            if (statement.grouping === 'group') statement.value.forEach((value) => groupColumns.push(value));
            if (statement.grouping === 'columns' && statement.distinct)
              statement.value.forEach((value) => groupColumns.push(value));

            return notNeededQueries.indexOf(statement.type) > -1 || statement.grouping === 'columns';
          });

          if (!isModel && counter.relatedData) {
            // Remove joining columns that break COUNT operation, eg. pivotal coulmns for belongsToMany relation.
            counter.relatedData.joinColumns = function() {};
          }

          qb.countDistinct.apply(qb, groupColumns.length > 0 ? groupColumns : targetIdColumn);
        })
        [fetchMethodName](countOptions)
        .then((result) => {
          const rowCount = extractRowCount(result);
          if (rowCount !== undefined) metadata.rowCount = rowCount;
        });
    };

    return Promise.join(paginate(), count(), (rows) => {
      const pageData = buildPaginationMetadata(pagination, metadata.rowCount);
      return Object.assign(rows, {pagination: pageData});
    });
  },

  PaginationError,
  normalizePaginationOptions,
  parseRowCount,
  extractRowCount,
  calculatePageCount,
  buildPaginationMetadata,

  // Sets the constraints necessary during a `model.save` call.
  saveConstraints: function(model, relatedData) {
    const data = {};

    if (
      relatedData &&
      !relatedData.isThrough() &&
      relatedData.type !== 'belongsToMany' &&
      relatedData.type !== 'belongsTo'
    ) {
      data[relatedData.key('foreignKey')] = relatedData.parentFk || model.get(relatedData.key('foreignKey'));
      if (relatedData.isMorph()) data[relatedData.key('morphKey')] = relatedData.key('morphValue');
    }

    return model.set(model.parse(data));
  },

  // Finds the specific `morphTo` target Model we should be working with, or throws
  // an error if none is matched.
  morphCandidate: function(candidates, morphValue) {
    const Target = _.find(candidates, (candidate) => candidate[1] === morphValue);

    if (!Target)
      throw new Error('The target polymorphic type "' + morphValue + '" is not one of the defined target types');

    return Target[0];
  },

  // If there are no arguments, return the current object's
  // query builder (or create and return a new one). If there are arguments,
  // call the query builder with the first argument, applying the rest.
  // If the first argument is an object, assume the keys are query builder
  // methods, and the values are the arguments for the query.
  query: function(obj, args) {
    // Ensure the object has a query builder.
    if (!obj._knex) {
      const tableName = _.result(obj, 'tableName');
      obj._knex = obj._builder(tableName);
    }

    // If there are no arguments, return the query builder.
    if (args.length === 0) return obj._knex;

    const method = args[0];

    if (_.isFunction(method)) {
      // `method` is a query builder callback. Call it on the query builder object.
      method.call(obj._knex, obj._knex);
    } else if (_.isObject(method)) {
      // `method` is an object. Use keys as methods and values as arguments to
      // the query builder.
      for (const key in method) {
        const target = Array.isArray(method[key]) ? method[key] : [method[key]];
        obj._knex[key].apply(obj._knex, target);
      }
    } else {
      // Otherwise assume that the `method` is string name of a query builder
      // method, and use the remaining args as arguments to that method.
      obj._knex[method].apply(obj._knex, args.slice(1));
    }

    return obj;
  },

  orderBy: function(obj, sort, order) {
    let tableName;
    let idAttribute;
    let _sort;

    if (obj.model) {
      tableName = obj.model.prototype.tableName;
      idAttribute = obj.model.prototype.idAttribute || 'id';
    } else {
      tableName = obj.constructor.prototype.tableName;
      idAttribute = obj.constructor.prototype.idAttribute || 'id';
    }

    if (sort && sort.indexOf('-') === 0) {
      _sort = sort.slice(1);
    } else if (sort) {
      _sort = sort;
    } else {
      _sort = idAttribute;
    }

    const _order = order || (sort && sort.indexOf('-') === 0 ? 'DESC' : 'ASC');

    if (_sort.indexOf('.') === -1) {
      _sort = `${tableName}.${_sort}`;
    }

    return obj.query((qb) => {
      qb.orderBy(_sort, _order);
    });
  }
};
