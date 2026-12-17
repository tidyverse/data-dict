#' Render a data dictionary as a self-contained HTML page
#'
#' The page includes profiles when the dictionary
#' points to available source files. You can also render a dictionary
#' without source files. For a validation report, use [dd_validate_data()].
#'
#' @md
#' @param dict A `data-dict.yaml` file or a directory containing one.
#' @param html Path for the new HTML page. Must not already exist.
#' @param browse Whether to open the page with [utils::browseURL()].
#' @param timeout Maximum rendering time in seconds. Defaults to no limit.
#' @return The absolute path to the HTML page, invisibly.
#' @export
#' @examplesIf FALSE
#' dd_render("inst/data")
dd_render <- function(
  dict = ".",
  html = tempfile(fileext = ".html"),
  browse = interactive(),
  timeout = Inf
) {
  if (file.exists(html) || isTRUE(nzchar(Sys.readlink(html), keepNA = TRUE))) {
    stop("Output path already exists: ", html, call. = FALSE)
  }
  # Released and development binaries can report the same version.
  help <- dd_run("--help", timeout = timeout)$output
  command <- if (any(grepl("^ +render-spec +", help))) "render-spec" else "render"
  dd_run(c(command, dict, "--output", html), timeout = timeout)
  html <- normalizePath(html, winslash = "/", mustWork = TRUE)
  if (browse) {
    utils::browseURL(html)
  }
  invisible(html)
}
