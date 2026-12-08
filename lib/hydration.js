// Hydration
// ---------
//
// Every row returned by the database has to become one (or more) model
// instances, and those instances always go through the same steps: parse the
// raw attributes, write them onto the model, normalize timestamp values and
// clear the change tracking. Those steps used to be inlined in the single
// model fetch, the collection fetch, the relation pairing and the eager load
// code paths, so changing one of them silently desynchronized the others.
//
// This module is the single place that knows how a database row is turned into
// model state. The callers stay distinct (a single fetch reuses its model
// instance while a collection builds new ones), they only delegate the shared
// work here.
'use strict';

const _ = require('lodash');
const CollectionBase = require('./base/collection');

// Runs the per-model bookkeeping that is always required after database
// attributes have been written onto a model: timestamp normalization and
// resetting of the `changed` hash. Keeping this a tiny standalone function
// means the hottest path (single model `fetch`) only pays for one extra
// function call instead of a generic, option-driven pipeline.
function finalizeModel(model) {
  model.formatTimestamps();
  model._reset();
  return model;
}

// Hydrates a single, already allocated model in place. This is the single
// model `fetch` path: the caller instance is reused rather than replaced.
function hydrateModel(model, row) {
  model.set(model.parse(row), {silent: true});
  return finalizeModel(model);
}

// Applies the post-pairing finalization that used to live at the end of
// `Relation#eagerPair`: eagerly created models are parsed a second time
// (after the raw attributes have served their purpose during pairing),
// timestamps are normalized, previous attributes are snapshotted and change
// tracking is reset. Returning the models keeps the call sites chainable.
function finalizeRelatedModels(models) {
  return _.map(models, (model) => {
    model.attributes = model.parse(model.attributes);
    finalizeModel(model);
    model._previousAttributes = _.cloneDeep(model.attributes);
    return model;
  });
}

// Common tail of both the single model and the collection fetch response
// handlers: joined relations (belongsToMany / through) need their pivot
// attributes split out into a pivot model.
function parsePivotIfJoined(relatedData, models) {
  if (relatedData && relatedData.isJoined()) {
    relatedData.parsePivot(models);
  }
}

// Turns raw eager-load rows into unparsed model instances. The models are
// intentionally created without running `parse` because the raw attribute
// names are needed while parent and child models are paired in
// `Relation#eagerPair`; parsing happens once pairing is done (see
// `finalizeRelatedModels`). This is the single row -> instance construction
// site for relation and eager load queries.
function createRelatedModels(relatedData, rows) {
  return _.map(rows, (row) => {
    if (relatedData.target.prototype instanceof CollectionBase) {
      return new relatedData.target.prototype.model(row)._reset();
    }
    return new relatedData.target(row)._reset();
  });
}

module.exports = {
  finalizeModel,
  hydrateModel,
  finalizeRelatedModels,
  parsePivotIfJoined,
  createRelatedModels
};
