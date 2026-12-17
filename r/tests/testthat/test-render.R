test_that("a dictionary renders without source files", {
  skip_if_no_cli()
  dir <- withr::local_tempdir()
  dict <- file.path(dir, "data-dict.yaml")
  writeLines(c(
    '$version: "0.1.0"',
    "$learn_more: https://data-dict.tidyverse.org/",
    "tables:",
    "  - name: otters",
    "    columns:",
    "      - name: species",
    "        type: string",
    "        examples: [lutra, pteronura]"
  ), dict)
  html <- file.path(dir, "otter census.html")

  page <- withVisible(dd_render(dict, html, browse = FALSE))

  expect_false(page$visible)
  expect_equal(page$value, normalizePath(html, winslash = "/"))
  contents <- paste(readLines(html, warn = FALSE), collapse = "\n")
  expect_match(contents, "<html", fixed = TRUE)
  expect_match(contents, "otters", fixed = TRUE)
})

test_that("an existing output is preserved", {
  html <- withr::local_tempfile()
  writeLines("keep", html)
  expect_error(dd_render(html = html, browse = FALSE), "already exists")
  expect_equal(readLines(html), "keep")
})

test_that("invalid dictionaries propagate the CLI error", {
  skip_if_no_cli()
  dir <- withr::local_tempdir()
  writeLines("tables: [", file.path(dir, "data-dict.yaml"))
  expect_error(dd_render(dir, browse = FALSE), "data-dict failed")
})

test_that("a dangling output link is preserved", {
  skip_on_os("windows")
  dir <- withr::local_tempdir()
  html <- file.path(dir, "index.html")
  target <- file.path(dir, "missing.html")
  expect_true(file.symlink(target, html))
  expect_error(dd_render(html = html, browse = FALSE), "already exists")
  expect_equal(Sys.readlink(html), target)
  expect_false(file.exists(target))
})
