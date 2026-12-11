#!/usr/bin/env python3
"""Build a private, verified local archive from a trusted G5 source-review DB.
Linux/WSL only. This is not an uploader, a D1 import, or a permission grant.
Ordinary CloudBoard upload limits remain unchanged.
"""
import argparse
import collections
import contextlib
import fcntl
import hashlib
import json
import os
import pathlib
import re
import shutil
import sqlite3
import stat
import sys
import time

MAX_SNAPSHOT = 64 * 1024 * 1024
MAX_FILE = 256 * 1024 * 1024
MAX_TOTAL = 3 * 1024 ** 3
MAX_SLOTS = 20000
MAX_WRITES = 20000
MAX_MANIFEST = 32 * 1024 * 1024
BUFFER = 1024 * 1024
ORDINARY_LIMIT = 20_000_000
APP_LIMIT = 9_000_000_000
SHA = re.compile(r"^[0-9a-f]{64}$")
BOARD = re.compile(r"^[A-Za-z0-9_]{1,20}$")
SLUG = re.compile(r"^[a-z][a-z0-9-]{1,39}$")
SAFE_OPTIONS = {"", "mail", "html1", "html2", "html1,mail", "html2,mail", "mail,html1", "mail,html2"}


class ArchiveError(Exception):
    pass


def require(condition, code):
    if not condition:
        raise ArchiveError(code)


def integer(value, minimum=0, maximum=2**31-1):
    return type(value) is int and minimum <= value <= maximum


def safe_segment(name):
    return (isinstance(name, str) and 0 < len(name.encode("utf-8")) <= 255
            and name == name.strip() and not name.startswith(".")
            and not name.endswith(".")
            and not re.search(r'[<>:"/\\|?*\x00-\x1f\x7f]', name)
            and not re.match(r"(?i)^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", name))


def strict_json(value):
    def pairs(items):
        result = {}
        for key, val in items:
            require(key not in result, "duplicate_json_key")
            result[key] = val
        return result
    return json.loads(value, object_pairs_hook=pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ArchiveError("invalid_json")))


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True,
                       separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")


def signature(st):
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns, st.st_nlink


def canonical_local(path):
    p = pathlib.Path(path)
    require(p.is_absolute() and not str(p).startswith("//"), "absolute_local_path_required")
    require(p.resolve(strict=True) == p, "noncanonical_or_link_path")
    return p


@contextlib.contextmanager
def directory(path, *, private=False, parent_fd=None):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent_fd)
    try:
        st = os.fstat(fd)
        if private:
            require(st.st_uid == os.getuid() and stat.S_IMODE(st.st_mode) == 0o700,
                    "private_directory_required")
        yield fd
    finally:
        os.close(fd)


@contextlib.contextmanager
def opened_file(name, *, dir_fd=None, private=False, size=None):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dir_fd)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1, "unsafe_file")
        if private:
            require(before.st_uid == os.getuid() and stat.S_IMODE(before.st_mode) == 0o600,
                    "private_file_required")
        if size is not None:
            require(before.st_size == size, "size_changed")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            yield stream, before
        after = os.fstat(fd)
        current = os.stat(name, dir_fd=dir_fd, follow_symlinks=False)
        require(signature(before) == signature(after) == signature(current), "file_changed")
    finally:
        os.close(fd)


def hash_stream(stream, size, sink=None):
    digest = hashlib.sha256()
    remaining = size
    while remaining:
        block = stream.read(min(BUFFER, remaining))
        require(bool(block), "short_read")
        remaining -= len(block)
        digest.update(block)
        if sink is not None:
            sink.write(block)
    require(not stream.read(1), "unexpected_extra_bytes")
    return digest.hexdigest()


def private_bytes(fd, name, limit):
    with opened_file(name, dir_fd=fd, private=True) as (stream, st):
        require(0 < st.st_size <= limit, "manifest_size")
        return stream.read()


def put_new(fd, name, data):
    # Publish only a fully written, flushed temporary file; never replace.
    temporary = "." + name + ".part"
    out = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                  0o600, dir_fd=fd)
    try:
        with os.fdopen(out, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(temporary, name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
    finally:
        os.unlink(temporary, dir_fd=fd)
        os.fsync(fd)


def parse_scope(value):
    scope = {}
    for pair in value.split(","):
        parts = pair.split(":")
        require(len(parts) == 2 and BOARD.fullmatch(parts[0]) and SLUG.fullmatch(parts[1])
                and parts[0] not in scope, "invalid_scope")
        scope[parts[0]] = parts[1]
    require(1 <= len(scope) <= 20 and len(set(scope.values())) == len(scope)
            and len({b.lower() for b in scope}) == len(scope), "invalid_scope")
    return scope


def board_policy(raw, group):
    fields = ("bo_list_level", "bo_read_level", "bo_download_level")
    require(all(integer(raw[k], 0, 10) for k in fields), "source_board_policy")
    require(all(integer(raw[k], -10**9, 10**9) for k in ("bo_read_point", "bo_download_point")),
            "source_board_policy")
    require(integer(raw["bo_use_secret"], 0, 2)
            and raw["bo_device"] in ("both", "pc", "mobile")
            and isinstance(raw["bo_use_cert"], str)
            and len(raw["bo_use_cert"]) <= 80
            and integer(group["gr_use_access"], 0, 1)
            and group["gr_device"] in ("both", "pc", "mobile"), "source_board_policy")
    return {**{k: raw[k] for k in fields + ("bo_read_point", "bo_download_point",
                                            "bo_use_secret", "bo_device", "bo_use_cert")},
            "gr_id": raw["gr_id"], "gr_use_access": group["gr_use_access"],
            "gr_device": group["gr_device"]}


def make_plan(snapshot, scope):
    """Trusted review snapshots only. Read the bounded metadata, never the source SQL."""
    snapshot = canonical_local(snapshot)
    with directory(snapshot.parent, private=True):
        with opened_file(snapshot, private=True) as (f, st):
            require(0 < st.st_size <= MAX_SNAPSHOT, "snapshot_size")
            for suffix in ("-wal", "-shm", "-journal"):
                require(not os.path.lexists(str(snapshot) + suffix), "snapshot_not_static")
            digest = hash_stream(f, st.st_size)
            db = sqlite3.connect(snapshot.as_uri() + "?mode=ro&immutable=1", uri=True)
            try:
                db.execute("PRAGMA query_only=ON")
                db.execute("PRAGMA trusted_schema=OFF")
                require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
                        and not db.execute("PRAGMA foreign_key_check").fetchall(), "snapshot_integrity")
                info = {k: strict_json(v) for k, v in db.execute(
                    "SELECT key,value FROM review_info LIMIT 101")}
                require(info.get("format") == "dcwx-source-review-v1"
                        and info.get("target_status") == "not_cloudboard_not_public",
                        "review_format")
                boards = {}
                groups = {}
                for key, raw in db.execute("SELECT source_id,source_data FROM source_groups LIMIT 101"):
                    g = strict_json(raw)
                    require(key == g["gr_id"] and key not in groups and len(groups) < 100,
                            "invalid_source_group")
                    groups[key] = g
                for key, slug, name, raw in db.execute(
                        "SELECT source_id,target_slug,target_name,source_data FROM source_boards LIMIT 21"):
                    b = strict_json(raw)
                    require(key in scope and slug == scope[key] and b["bo_table"] == key
                            and key not in boards and b["gr_id"] in groups
                            and isinstance(name, str) and 0 < len(name) <= 80,
                            "board_scope_mismatch")
                    boards[key] = {"target_slug": slug, "target_name": name,
                                   "policy": board_policy(b, groups[b["gr_id"]]),
                                   "posts": b["bo_count_write"], "comments": b["bo_count_comment"]}
                    require(integer(boards[key]["posts"], 0, 5000)
                            and integer(boards[key]["comments"], 0, 15000), "source_board_count")
                require(set(boards) == set(scope), "board_scope_mismatch")
                writes = {}
                threads = set()
                counts = collections.Counter()
                for b, wid, kind, parent, raw in db.execute(
                        "SELECT source_board,source_id,kind,parent_id,source_data FROM source_writes LIMIT ?",
                        (MAX_WRITES + 1,)):
                    w = strict_json(raw)
                    require(len(writes) < MAX_WRITES and b in scope and integer(wid, 1)
                            and integer(parent, 1) and (b, wid) not in writes
                            and kind in ("post", "comment") and w["wr_id"] == wid
                            and w["wr_parent"] == parent
                            and w["wr_is_comment"] == int(kind == "comment")
                            and integer(w["wr_file"], 0, MAX_SLOTS)
                            and isinstance(w["wr_option"], str) and len(w["wr_option"]) <= 120,
                            "invalid_source_write")
                    if kind == "post":
                        require(parent == wid, "invalid_source_parent")
                    writes[b, wid] = (kind, parent, w["wr_file"])
                    counts[b, kind] += 1
                    if w["wr_option"] not in SAFE_OPTIONS:
                        threads.add((b, parent))
                for (b, wid), (kind, parent, _) in writes.items():
                    require(writes.get((b, parent), (None,))[0] == "post", "invalid_source_parent")
                for b, board in boards.items():
                    require(counts[b, "post"] == board["posts"]
                            and counts[b, "comment"] == board["comments"], "source_board_count")
                files, slots, paths, objects = [], set(), set(), {}
                empty = 0
                actual_counts = collections.Counter()
                empty_counts = collections.Counter()
                for b, wid, slot, raw, status, sha, size in db.execute(
                        "SELECT source_board,source_post_id,slot,source_data,status,sha256,actual_bytes "
                        "FROM source_attachments ORDER BY source_board,source_post_id,slot LIMIT ?",
                        (MAX_SLOTS + 1,)):
                    a = strict_json(raw)
                    key = (b, wid, slot)
                    require(len(slots) < MAX_SLOTS and b in scope and (b, wid) in writes
                            and integer(slot) and key not in slots and a["bo_table"] == b
                            and a["wr_id"] == wid and a["bf_no"] == slot, "invalid_file_reference")
                    slots.add(key)
                    require(all(a[k] == "" for k in ("bf_fileurl", "bf_thumburl", "bf_storage")),
                            "external_storage_unsupported")
                    if status == "empty_slot":
                        require(a["bf_file"] == a["bf_source"] == "" and a["bf_filesize"] == 0
                                and sha is None and size is None, "invalid_empty_slot")
                        empty += 1
                        empty_counts[b, wid] += 1
                        continue
                    require(status == "verified_local" and integer(size, 1, MAX_FILE)
                            and size == a["bf_filesize"] and isinstance(sha, str)
                            and SHA.fullmatch(sha), "unverified_source_attachment")
                    require(safe_segment(b) and safe_segment(a["bf_file"])
                            and isinstance(a["bf_source"], str) and 0 < len(a["bf_source"]) <= 255
                            and not re.search(r"[\x00-\x1f\x7f]", a["bf_source"]), "unsafe_source_filename")
                    path = b + "/" + a["bf_file"]
                    require(path.casefold() not in paths, "storage_path_collision")
                    paths.add(path.casefold())
                    kind, parent, _ = writes[b, wid]
                    actual_counts[b, wid] += 1
                    old = objects.setdefault(sha, size)
                    require(old == size, "object_size_conflict")
                    # Even a nominally public source is private here. Policy is
                    # descriptive only and cannot authorize a new attachment.
                    files.append({"source_board": b, "target_slug": scope[b], "source_id": wid,
                                  "source_post_id": parent, "source_kind": kind, "slot": slot,
                                  "source_path": path, "original_name": a["bf_source"],
                                  "bytes": size, "sha256": sha, "blob": "objects/" + sha + ".blob",
                                  "restricted_thread": (b, parent) in threads,
                                  "above_ordinary_limit": size > ORDINARY_LIMIT,
                                  "target_post_id": None, "target_attachment_id": None,
                                  "publication": "held_private_admin_review"})
                # Historical G5 can count a retained, completely empty file
                # slot in wr_file. Accept only that exact explained difference;
                # an unexplained count mismatch still refuses the package.
                count_adjustments = []
                for (b, wid), (_, _, declared) in sorted(writes.items()):
                    actual = actual_counts[b, wid]
                    if declared != actual:
                        require(declared == actual + empty_counts[b, wid]
                                and empty_counts[b, wid] > 0, "file_count_mismatch")
                        count_adjustments.append({"source_board": b, "source_id": wid,
                                                  "declared_slots": declared,
                                                  "actual_files": actual,
                                                  "empty_slots": empty_counts[b, wid]})
                total = sum(f["bytes"] for f in files)
                unique_bytes = sum(objects.values())
                require(files and total <= MAX_TOTAL, "archive_size_limit")
                summary = {"files": len(files), "empty_slots": empty, "logical_bytes": total,
                           "posts_with_counted_empty_slots": len(count_adjustments),
                           "unique_objects": len(objects), "unique_bytes": unique_bytes,
                           "above_ordinary_limit": sum(f["above_ordinary_limit"] for f in files),
                           "large_file_bytes": sum(f["bytes"] for f in files if f["above_ordinary_limit"]),
                           "restricted_thread_files": sum(f["restricted_thread"] for f in files),
                           "max_file_bytes": max(f["bytes"] for f in files),
                           "app_storage_ceiling_bytes": APP_LIMIT,
                           "theoretical_remaining_bytes_before_other_usage": APP_LIMIT - total,
                           "minimum_future_puts_without_dedup": len(files),
                           "minimum_future_verification_reads_without_dedup": len(files),
                           "ordinary_upload_limit_bytes": ORDINARY_LIMIT}
                plan = {"format": "cloudboard-private-attachment-package-v1",
                        "source_snapshot_sha256": digest, "scope": scope, "boards": boards,
                        "summary": summary, "files": files, "count_adjustments": count_adjustments,
                        "policy": {"public": False, "local_only": True,
                                   "remote_upload": False, "d1_rows_created": False,
                                   "ordinary_upload_limit_changed": False,
                                   "requires_admin_review": True}}
                require(len(encoded(plan)) <= MAX_MANIFEST, "manifest_size")
                return plan
            finally:
                db.close()


def check_blob(fd, name, sha, size):
    with opened_file(name, dir_fd=fd, private=True, size=size) as (f, _):
        require(hash_stream(f, size) == sha, "package_hash_mismatch")


def exists_at(fd, name):
    try:
        os.stat(name, dir_fd=fd, follow_symlinks=False)
        return True
    except FileNotFoundError:
        return False


def copy_blob(root_fd, objects_fd, item):
    name = item["sha256"] + ".blob"
    temporary = "." + name + ".part"
    # Never take an existing blob's validity on trust, including on resume.
    # A crash may leave a temporary path. Require explicit inspection instead
    # of deleting files that the process did not create during this run.
    require(not exists_at(objects_fd, temporary), "interrupted_temporary_file_requires_review")
    if exists_at(objects_fd, name):
        check_blob(objects_fd, name, item["sha256"], item["bytes"])
        return False
    b, filename = item["source_path"].split("/")
    created = False
    try:
        with directory(b, parent_fd=root_fd) as board_fd:
            with opened_file(filename, dir_fd=board_fd, size=item["bytes"]) as (source, _):
                out = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                              0o600, dir_fd=objects_fd)
                created = True
                with os.fdopen(out, "wb") as sink:
                    sha = hash_stream(source, item["bytes"], sink)
                    require(sha == item["sha256"], "source_hash_mismatch")
                    sink.flush()
                    os.fsync(sink.fileno())
                # Re-open and verify the local copy before making it a blob.
                check_blob(objects_fd, temporary, sha, item["bytes"])
        # The source's final fstat/path checks must pass before publishing.
        os.link(temporary, name, src_dir_fd=objects_fd, dst_dir_fd=objects_fd, follow_symlinks=False)
    finally:
        if created:
            os.unlink(temporary, dir_fd=objects_fd)
            os.fsync(objects_fd)
    return True


def verify_source_ref(root_fd, item):
    b, name = item["source_path"].split("/")
    with directory(b, parent_fd=root_fd) as board_fd:
        with opened_file(name, dir_fd=board_fd, size=item["bytes"]) as (f, _):
            require(hash_stream(f, item["bytes"]) == item["sha256"], "source_hash_mismatch")


def expected_objects(plan):
    return {f["sha256"] + ".blob" for f in plan["files"]}


def verify_open_package(fd, plan):
    require(set(os.listdir(fd)) == {"manifest.json", "objects", "complete.json"},
            "package_not_complete")
    require(private_bytes(fd, "manifest.json", MAX_MANIFEST) == encoded(plan),
            "package_manifest_mismatch")
    expected = {"format": "cloudboard-private-attachment-complete-v1",
                "manifest_sha256": hashlib.sha256(encoded(plan)).hexdigest(),
                "files": plan["summary"]["files"],
                "unique_objects": plan["summary"]["unique_objects"],
                "unique_bytes": plan["summary"]["unique_bytes"],
                "remote_uploaded": False}
    require(private_bytes(fd, "complete.json", 4096) == encoded(expected),
            "completion_mismatch")
    with directory("objects", private=True, parent_fd=fd) as objects:
        require(set(os.listdir(objects)) == expected_objects(plan), "package_object_set")
        checked = set()
        for f in plan["files"]:
            if f["sha256"] not in checked:
                check_blob(objects, f["sha256"] + ".blob", f["sha256"], f["bytes"])
                checked.add(f["sha256"])
    return expected


def verify_package(output, plan):
    output = canonical_local(output)
    with directory(output, private=True) as fd:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        return verify_open_package(fd, plan)


def build_package(snapshot, files_root, output, scope, *, resume=False, progress=None):
    require(os.name == "posix" and sys.platform.startswith("linux"), "linux_wsl_required")
    plan = make_plan(snapshot, scope)
    root = canonical_local(files_root)
    output = pathlib.Path(output)
    require(output.is_absolute() and output.name not in ("", ".", "..")
            and safe_segment(output.name), "output_path")
    parent = canonical_local(output.parent)
    require(not (parent == root or root in parent.parents), "output_inside_source")
    data = encoded(plan)
    start = time.monotonic()
    with directory(parent, private=True) as parent_fd:
        if not resume:
            require(shutil.disk_usage(parent).free >= plan["summary"]["unique_bytes"] + 64*1024*1024,
                    "insufficient_free_space")
            os.mkdir(output.name, mode=0o700, dir_fd=parent_fd)
            os.fsync(parent_fd)
        with directory(output.name, private=True, parent_fd=parent_fd) as fd:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if resume:
                require(private_bytes(fd, "manifest.json", MAX_MANIFEST) == data,
                        "package_manifest_mismatch")
                require(set(os.listdir(fd)).issubset({"manifest.json", "objects", "complete.json"}),
                        "unexpected_package_entries")
                if exists_at(fd, "complete.json"):
                    verified = verify_open_package(fd, plan)
                    return {**plan["summary"], **verified, "status": "already_complete",
                            "output": str(output), "elapsed_seconds": round(time.monotonic()-start, 3)}
            else:
                put_new(fd, "manifest.json", data)
            if not exists_at(fd, "objects"):
                os.mkdir("objects", mode=0o700, dir_fd=fd)
                os.fsync(fd)
            with directory("objects", private=True, parent_fd=fd) as objects, directory(root) as source:
                require(set(os.listdir(objects)).issubset(expected_objects(plan)),
                        "unexpected_or_interrupted_blob")
                checked = set()
                written = reused = 0
                logical_done = 0
                for f in plan["files"]:
                    if f["sha256"] not in checked:
                        # Reverify source references even for existing blobs on a
                        # resumed, incomplete archive. Do not publish stale source.
                        name = f["sha256"] + ".blob"
                        if exists_at(objects, name):
                            verify_source_ref(source, f)
                        if copy_blob(source, objects, f):
                            written += 1
                        else:
                            reused += 1
                        checked.add(f["sha256"])
                    else:
                        # Different source references may share identical bytes.
                        verify_source_ref(source, f)
                    logical_done += f["bytes"]
                    if progress:
                        progress(logical_done, plan["summary"]["logical_bytes"])
                require(set(os.listdir(objects)) == expected_objects(plan), "package_object_set")
            completion = {"format": "cloudboard-private-attachment-complete-v1",
                          "manifest_sha256": hashlib.sha256(data).hexdigest(),
                          "files": plan["summary"]["files"],
                          "unique_objects": plan["summary"]["unique_objects"],
                          "unique_bytes": plan["summary"]["unique_bytes"], "remote_uploaded": False}
            # This marker is local completion only, never a publish authorization.
            put_new(fd, "complete.json", encoded(completion))
            result = verify_open_package(fd, plan)
    return {**plan["summary"], **result, "status": "complete", "output": str(output),
            "written_objects": written, "reused_objects": reused,
            "elapsed_seconds": round(time.monotonic()-start, 3)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", required=True)
    parser.add_argument("--scope", required=True, help="source:target,source:target")
    parser.add_argument("--files-root")
    parser.add_argument("--output")
    parser.add_argument("--confirm", choices=["private-admin-archive"])
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    require(sys.platform.startswith("linux") and os.name == "posix", "linux_wsl_required")
    os.umask(0o077)
    scope = parse_scope(args.scope)
    if args.verify:
        require(args.output and not args.resume and not args.confirm and not args.files_root,
                "verify_arguments")
        plan = make_plan(args.snapshot, scope)
        result = {**plan["summary"], **verify_package(args.output, plan), "status": "verified"}
    elif args.output:
        require(args.confirm == "private-admin-archive" and args.files_root, "archive_confirmation_required")
        last = [-10]
        def progress(done, total):
            value = done*100//total
            if value >= last[0]+10 or value == 100:
                print("[{}%] local verified bytes {}/{}".format(value, done, total), file=sys.stderr, flush=True)
                last[0] = value
        result = build_package(args.snapshot, args.files_root, args.output, scope,
                               resume=args.resume, progress=progress)
    else:
        require(not args.resume and not args.confirm and not args.files_root, "preview_arguments")
        result = {**make_plan(args.snapshot, scope)["summary"], "status": "plan_only"}
    print(json.dumps(result, ensure_ascii=True, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (ArchiveError, OSError, ValueError, sqlite3.Error, KeyError, TypeError) as exc:
        # Do not log private filenames, member IDs, or source content.
        code = str(exc) if isinstance(exc, ArchiveError) else "validation_or_io_failure"
        print("Private attachment archive refused: " + code, file=sys.stderr)
        sys.exit(1)
