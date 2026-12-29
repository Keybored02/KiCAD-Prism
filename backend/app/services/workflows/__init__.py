"""Workflows written in Prism: a series of commands and the files to keep from each.

The design is in ``docs/architecture/adr-output-tools.md`` (§3.2, §3.3).

* ``definition``: what a workflow contains, and the checks made when it is saved.
* ``builtin``: the three every project has (Design, Manufacturing, Render).
* ``store``: versions, sharing, each project's settings and the uploaded files.

Nothing here runs a command.
"""
