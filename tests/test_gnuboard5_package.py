"""Synthetic Linux/WSL tests for the private attachment packager."""
import fcntl
import hashlib
import importlib.util
import json
import os
import pathlib
import sqlite3
import stat
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "scripts" / "gnuboard5-package.py"
SPEC = importlib.util.spec_from_file_location("gnuboard5_package", SCRIPT)
pkg = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pkg)

SCHEMA = """
PRAGMA foreign_keys=ON;
CREATE TABLE source_boards(source_id TEXT PRIMARY KEY,target_slug TEXT UNIQUE NOT NULL,target_name TEXT NOT NULL,source_data TEXT NOT NULL);
CREATE TABLE source_groups(source_id TEXT PRIMARY KEY,source_data TEXT NOT NULL);
CREATE TABLE source_writes(source_board TEXT REFERENCES source_boards(source_id),source_id INTEGER,kind TEXT,parent_id INTEGER,source_data TEXT NOT NULL,PRIMARY KEY(source_board,source_id));
CREATE TABLE source_attachments(source_board TEXT,source_post_id INTEGER,slot INTEGER,source_data TEXT NOT NULL,status TEXT NOT NULL,sha256 TEXT,actual_bytes INTEGER,PRIMARY KEY(source_board,source_post_id,slot),FOREIGN KEY(source_board,source_post_id) REFERENCES source_writes(source_board,source_id));
CREATE TABLE review_info(key TEXT PRIMARY KEY,value TEXT NOT NULL);
"""
SCOPE = {"free": "patch", "membership": "membership"}


def hash_bytes(data):
    return hashlib.sha256(data).hexdigest()


class PackageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="g5-private-package-")
        self.addCleanup(self.tmp.cleanup)
        self.base = pathlib.Path(self.tmp.name)
        self.snapshot = self.base / "review.sqlite"
        self.source = self.base / "source"
        self.source.mkdir(mode=0o700)
        self.out = self.base / "private-package"
        self.db = sqlite3.connect(self.snapshot)
        os.chmod(self.snapshot, 0o600)
        self.db.executescript(SCHEMA)
        self.db.executemany("INSERT INTO review_info VALUES(?,?)",
                            [(k, json.dumps(v)) for k, v in {
                                "format": "dcwx-source-review-v1",
                                "target_status": "not_cloudboard_not_public"
                            }.items()])
        group = {"gr_id": "community", "gr_use_access": 0, "gr_device": "both"}
        self.db.execute("INSERT INTO source_groups VALUES(?,?)", ("community", json.dumps(group)))
        for b, slug in SCOPE.items():
            policy = {"bo_table": b, "gr_id": "community", "bo_list_level": 1,
                      "bo_read_level": 1 if b == "free" else 2,
                      "bo_download_level": 1, "bo_read_point": 0, "bo_download_point": 0,
                      "bo_use_secret": 1, "bo_device": "both", "bo_use_cert": "",
                      "bo_count_write": 1 if b == "membership" else 2,
                      "bo_count_comment": 0 if b == "membership" else 1}
            self.db.execute("INSERT INTO source_boards VALUES(?,?,?,?)",
                            (b, slug, "Game patch" if b == "free" else "Membership", json.dumps(policy)))
            (self.source / b).mkdir()
        self.add_write("free", 1, 1, 2)
        self.add_write("free", 2, 2, 1)
        self.add_write("free", 3, 2, 0, kind="comment", option="secret")
        self.add_write("membership", 1, 1, 1, option="secret")
        self.a = b"synthetic attachment A"
        self.b = b"synthetic attachment B"
        self.add_file("free", 1, 0, "first.dat", self.a)
        self.add_file("free", 1, 1, "", b"", empty=True)
        self.add_file("free", 2, 0, "second.dat", self.b)
        self.add_file("membership", 1, 0, "same.dat", self.a)
        self.db.commit()
        self.db.close()

    def add_write(self, board, wid, parent, files, kind="post", option="html1"):
        raw = {"wr_id": wid, "wr_parent": parent, "wr_is_comment": int(kind == "comment"),
               "wr_file": files, "wr_option": option}
        self.db.execute("INSERT INTO source_writes VALUES(?,?,?,?,?)",
                        (board, wid, kind, parent, json.dumps(raw)))

    def add_file(self, board, wid, slot, name, payload, empty=False):
        raw = {"bo_table": board, "wr_id": wid, "bf_no": slot, "bf_source": "original.dat" if name else "",
               "bf_file": name, "bf_fileurl": "", "bf_thumburl": "", "bf_storage": "",
               "bf_filesize": len(payload)}
        if not empty:
            (self.source / board / name).write_bytes(payload)
        self.db.execute("INSERT INTO source_attachments VALUES(?,?,?,?,?,?,?)",
                        (board, wid, slot, json.dumps(raw), "empty_slot" if empty else "verified_local",
                         None if empty else hash_bytes(payload), None if empty else len(payload)))

    def edit(self, sql, args=()):
        with sqlite3.connect(self.snapshot) as db:
            db.execute(sql, args)

    def plan(self, scope=SCOPE):
        return pkg.make_plan(self.snapshot, scope)

    def build(self, resume=False):
        return pkg.build_package(self.snapshot, self.source, self.out, SCOPE, resume=resume)

    def test_plan_preserves_scope_policy_and_explained_empty_slots(self):
        before = self.snapshot.read_bytes()
        plan = self.plan()
        self.assertEqual(plan["scope"], SCOPE)
        self.assertEqual(plan["boards"]["membership"]["policy"]["bo_read_level"], 2)
        self.assertEqual(plan["summary"]["files"], 3)
        self.assertEqual(plan["summary"]["empty_slots"], 1)
        self.assertEqual(plan["summary"]["posts_with_counted_empty_slots"], 1)
        self.assertEqual(plan["summary"]["restricted_thread_files"], 2)
        self.assertEqual(plan["summary"]["unique_objects"], 2)
        self.assertEqual(plan["summary"]["logical_bytes"], len(self.a)*2+len(self.b))
        self.assertEqual(plan["summary"]["unique_bytes"], len(self.a)+len(self.b))
        self.assertFalse(plan["policy"]["public"])
        self.assertFalse(plan["policy"]["ordinary_upload_limit_changed"])
        self.assertTrue(all(f["target_post_id"] is None and f["target_attachment_id"] is None
                            for f in plan["files"]))
        self.assertEqual(plan["count_adjustments"], [{"source_board": "free", "source_id": 1,
                                                     "declared_slots": 2, "actual_files": 1, "empty_slots": 1}])
        self.assertEqual(self.snapshot.read_bytes(), before)
        self.assertFalse(self.out.exists())

    def test_private_package_dedup_verify_and_idempotency(self):
        before = self.snapshot.read_bytes()
        result = self.build()
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["written_objects"], 2)
        self.assertEqual(result["remote_uploaded"], False)
        self.assertEqual(stat.S_IMODE(self.out.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((self.out / "manifest.json").stat().st_mode), 0o600)
        self.assertEqual((self.out / "objects" / (hash_bytes(self.a)+".blob")).read_bytes(), self.a)
        self.assertEqual((self.out / "objects" / (hash_bytes(self.b)+".blob")).read_bytes(), self.b)
        self.assertEqual(pkg.verify_package(self.out, self.plan())["files"], 3)
        self.assertEqual(self.build(resume=True)["status"], "already_complete")
        with self.assertRaises(FileExistsError):
            self.build()
        self.assertEqual(self.snapshot.read_bytes(), before)
        self.assertEqual((self.source / "free/first.dat").read_bytes(), self.a)
        self.assertEqual((self.source / "membership/same.dat").read_bytes(), self.a)

    def test_same_size_source_corruption_stops_then_verified_resume(self):
        source = self.source / "free/second.dat"
        source.write_bytes(b"x"*len(self.b))
        with self.assertRaisesRegex(pkg.ArchiveError, "source_hash_mismatch"):
            self.build()
        self.assertFalse((self.out / "complete.json").exists())
        objects = self.out / "objects"
        self.assertEqual(sorted(p.name for p in objects.iterdir()), [hash_bytes(self.a)+".blob"])
        self.assertEqual(source.read_bytes(), b"x"*len(self.b))
        source.write_bytes(self.b)
        result = self.build(resume=True)
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["reused_objects"], 1)
        self.assertEqual(result["written_objects"], 1)
        self.assertEqual(pkg.verify_package(self.out, self.plan())["unique_objects"], 2)

    def test_package_tampering_fails_without_overwrite(self):
        self.build()
        blob = self.out / "objects" / (hash_bytes(self.a)+".blob")
        blob.write_bytes(b"!"*len(self.a))
        for verify in (lambda: pkg.verify_package(self.out, self.plan()), lambda: self.build(resume=True)):
            with self.assertRaisesRegex(pkg.ArchiveError, "package_hash_mismatch"):
                verify()
        self.assertEqual(blob.read_bytes(), b"!"*len(self.a))

    def test_scope_and_unexplained_count_fail_closed(self):
        with self.assertRaisesRegex(pkg.ArchiveError, "board_scope_mismatch"):
            self.plan({"free":"patch"})
        with self.assertRaisesRegex(pkg.ArchiveError, "board_scope_mismatch"):
            self.plan({"free":"other", "membership":"membership"})
        with self.assertRaisesRegex(pkg.ArchiveError, "invalid_scope"):
            pkg.parse_scope("free:patch,free:other")
        with self.assertRaisesRegex(pkg.ArchiveError, "invalid_scope"):
            pkg.parse_scope("free:patch,membership:patch")
        self.edit("UPDATE source_writes SET source_data=json_set(source_data,'$.wr_file',3) "
                  "WHERE source_board='free' AND source_id=1")
        with self.assertRaisesRegex(pkg.ArchiveError, "file_count_mismatch"):
            self.plan()

    def test_unsafe_file_and_external_storage_rejected(self):
        self.edit("UPDATE source_attachments SET source_data=json_set(source_data,'$.bf_file','../outside') "
                  "WHERE source_board='free' AND source_post_id=1 AND slot=0")
        with self.assertRaisesRegex(pkg.ArchiveError, "unsafe_source_filename"):
            self.plan()
        self.edit("UPDATE source_attachments SET source_data=json_set(source_data,'$.bf_file','first.dat','$.bf_fileurl','https://example.invalid/object') "
                  "WHERE source_board='free' AND source_post_id=1 AND slot=0")
        with self.assertRaisesRegex(pkg.ArchiveError, "external_storage_unsupported"):
            self.plan()

    def test_source_symlinks_and_hardlinks_refused(self):
        original = self.source / "free/first.dat"
        elsewhere = self.base / "outside.dat"
        original.rename(elsewhere)
        original.symlink_to(elsewhere)
        with self.assertRaises(OSError):
            self.build()
        self.assertFalse((self.out / "complete.json").exists())
        original.unlink()
        os.link(elsewhere, original)
        with self.assertRaisesRegex(pkg.ArchiveError, "unsafe_file"):
            self.build(resume=True)
        self.assertEqual(elsewhere.read_bytes(), self.a)

    def test_unexpected_staging_entry_and_concurrent_writer_refused(self):
        source = self.source / "free/second.dat"
        source.write_bytes(b"x"*len(self.b))
        with self.assertRaises(pkg.ArchiveError):
            self.build()
        source.write_bytes(self.b)
        marker = self.out / "objects" / ".interrupted.part"
        marker.write_bytes(b"unknown")
        with self.assertRaisesRegex(pkg.ArchiveError, "unexpected_or_interrupted_blob"):
            self.build(resume=True)
        self.assertEqual(marker.read_bytes(), b"unknown")
        marker.unlink()
        fd = os.open(self.out, os.O_RDONLY | os.O_DIRECTORY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                self.build(resume=True)
        finally:
            os.close(fd)
        self.assertEqual(self.build(resume=True)["status"], "complete")

    def test_large_legacy_payload_is_private_and_ordinary_limit_unmodified(self):
        payload = b"Z" * (pkg.ORDINARY_LIMIT+1)
        p = self.source / "free/second.dat"
        p.write_bytes(payload)
        self.edit("UPDATE source_attachments SET source_data=json_set(source_data,'$.bf_filesize',?),sha256=?,actual_bytes=? "
                  "WHERE source_board='free' AND source_post_id=2", (len(payload),hash_bytes(payload),len(payload)))
        result = self.build()
        self.assertEqual(result["above_ordinary_limit"], 1)
        self.assertEqual(result["large_file_bytes"], len(payload))
        self.assertEqual(result["ordinary_upload_limit_bytes"], 20_000_000)
        self.assertEqual(pkg.verify_package(self.out, self.plan())["files"], 3)
        self.edit("UPDATE source_attachments SET source_data=json_set(source_data,'$.bf_filesize',?),actual_bytes=? "
                  "WHERE source_board='free' AND source_post_id=2", (pkg.MAX_FILE+1,pkg.MAX_FILE+1))
        with self.assertRaisesRegex(pkg.ArchiveError, "unverified_source_attachment"):
            self.plan()

    def test_snapshot_and_package_privacy_guards(self):
        os.chmod(self.snapshot, 0o644)
        with self.assertRaisesRegex(pkg.ArchiveError, "private_file_required"):
            self.plan()
        os.chmod(self.snapshot, 0o600)
        self.build()
        os.chmod(self.out, 0o755)
        with self.assertRaisesRegex(pkg.ArchiveError, "private_directory_required"):
            pkg.verify_package(self.out, self.plan())

if __name__ == "__main__":
    unittest.main()
