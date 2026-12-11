import hashlib
import importlib.util
import json
import os
import pathlib
import sqlite3
import tempfile
import unittest

spec=importlib.util.spec_from_file_location("editor_package",pathlib.Path(__file__).resolve().parents[1]/"scripts"/"gnuboard5-editor-package.py")
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class EditorPackageTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix="g5-editor-")
        self.addCleanup(self.temp.cleanup)
        self.base=pathlib.Path(self.temp.name)
        self.snapshot=self.base/"source.sqlite"
        with sqlite3.connect(self.snapshot) as db:
            db.executescript("""
            CREATE TABLE review_info(key TEXT PRIMARY KEY,value TEXT);
            CREATE TABLE source_boards(source_id TEXT,target_slug TEXT,target_name TEXT,source_data TEXT);
            CREATE TABLE source_groups(source_data TEXT);
            CREATE TABLE source_writes(source_board TEXT,source_id INTEGER,source_data TEXT);
            CREATE TABLE source_attachments(source_board TEXT,source_post_id INTEGER,slot INTEGER,status TEXT,sha256 TEXT,actual_bytes INTEGER);
            CREATE TABLE source_members(source_no INTEGER,source_id TEXT);
            """)
            db.executemany("INSERT INTO review_info VALUES(?,?)",[("format",json.dumps("dcwx-source-review-v1")),("target_status",json.dumps("not_cloudboard_not_public"))])
            db.execute("INSERT INTO source_boards VALUES('free','patch','Patch','{}')")
            db.execute("INSERT INTO source_members VALUES(1,'writer')")
        os.chmod(self.snapshot,0o600)
        self.root=self.base/"source"
        (self.root/"a").mkdir(parents=True)
        self.image=b"\x89PNG\r\n\x1a\nsynthetic-signature-only"
        (self.root/"a"/"one.png").write_bytes(self.image)
        (self.root/"a"/"two.png").write_bytes(self.image)
        (self.root/"a"/"bad.png").write_bytes(b"<script>not an image</script>")
        self.review=self.base/"review.json"
        self.out=self.base/"package"
        self.refs=["a/one.png","a/one.png","a/two.png","a/missing.png","a/bad.png",None]
        self.make_review()

    def make_review(self):
        refs=[{"source_post_id":"free-1","ordinal":i+1,"kind":"local_editor" if path else "unresolved_image","path":path,"target_attachment_id":None,"source_url_sha256":"a"*64} for i,path in enumerate(self.refs)]
        raw={"format":"cloudboard-gnuboard5-private-content-review-v1","snapshot_sha256":m.snapshot_hash(self.snapshot),"policy":{"public":False,"preview_is_not_publishable":True},"posts":[{"source_id":"free-1"}],"images":refs,"report":{"local_image_references":sum(p is not None for p in self.refs),"unresolved_image_references":self.refs.count(None),"unique_local_images":len(set(p for p in self.refs if p))}}
        data=m.p.encoded(raw)
        self.review.write_bytes(data);os.chmod(self.review,0o600)
        self.sha=hashlib.sha256(data).hexdigest()

    def pack(self):
        return m.pack(self.snapshot,self.review,self.sha,self.root,self.out)

    def test_pack_deduplicates_keeps_missing_and_external_explicit_and_verifies(self):
        original=self.snapshot.read_bytes()
        result=self.pack()
        self.assertEqual(result["status_counts"],{"unsupported_signature":1,"missing":1,"copied_hash_verified":2})
        self.assertEqual(result["unique_objects"],1)
        self.assertEqual(result["verified_bytes"],2*len(self.image))
        self.assertEqual(result["unique_bytes"],len(self.image))
        self.assertFalse(result["all_local_sources_present"])
        self.assertFalse(result["remote_uploaded"])
        self.assertEqual(m.verify(self.snapshot,self.review,self.sha,self.out)["status"],"verified")
        self.assertEqual(self.snapshot.read_bytes(),original)
        self.assertEqual((self.root/"a"/"one.png").read_bytes(),self.image)
        with self.assertRaises(FileExistsError):self.pack()
        self.assertTrue((self.out/"complete.json").is_file())
        blob=next((self.out/"objects").iterdir())
        blob.write_bytes(b"x"*len(self.image))
        with self.assertRaisesRegex(m.p.ArchiveError,"package_hash_mismatch"):
            m.verify(self.snapshot,self.review,self.sha,self.out)

    def test_links_and_traversal_are_not_copied(self):
        (self.root/"a"/"one.png").unlink()
        (self.root/"a"/"one.png").symlink_to(self.root/"a"/"two.png")
        self.assertEqual(self.pack()["status_counts"]["unsafe_or_unreadable"],1)
        self.refs=["../outside.png"];self.make_review()
        with self.assertRaisesRegex(m.p.ArchiveError,"image_path"):
            m.load_review(self.snapshot,self.review,self.sha)

    def test_review_hash_snapshot_and_private_mode_checks(self):
        with self.assertRaisesRegex(m.p.ArchiveError,"review_hash_mismatch"):
            m.pack(self.snapshot,self.review,"f"*64,self.root,self.out)
        self.assertFalse(self.out.exists())
        os.chmod(self.review,0o644)
        with self.assertRaisesRegex(m.p.ArchiveError,"private_file_required"):self.pack()
        os.chmod(self.review,0o600)
        with sqlite3.connect(self.snapshot) as db:db.execute("INSERT INTO source_members VALUES(2,'other')")
        with self.assertRaisesRegex(m.p.ArchiveError,"review_identity"):self.pack()

    def test_extract_trusted_snapshot_preserves_scope_and_no_write(self):
        before=self.snapshot.read_bytes()
        raw=json.loads(m.extract(self.snapshot,"g5-test","https://www.example.invalid",540))
        self.assertEqual(raw["boards"][0]["target_slug"],"patch")
        self.assertEqual(raw["member_ids"],["writer"])
        self.assertEqual(raw["snapshot_sha256"],hashlib.sha256(before).hexdigest())
        self.assertEqual(self.snapshot.read_bytes(),before)
        with self.assertRaisesRegex(m.p.ArchiveError,"review_identity"):
            m.extract(self.snapshot,"g5-test","https://bad.invalid/path",540)

if __name__=="__main__":
    unittest.main()
