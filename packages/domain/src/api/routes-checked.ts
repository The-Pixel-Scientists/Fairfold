// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether every route contract has already passed checkRoute() in this build.
//
// From source it has not, so each is checked as its module loads. That is
// about half of the API's start, and its answer never changes for the same
// code, so apps/api/bundle.ts runs the check once while it builds the
// API's image, stops the build if any route fails, and puts `true` here.

export const ROUTES_CHECKED: boolean = false;
