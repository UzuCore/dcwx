<?php
// Local, read-only extraction. Run only through the private roster reviewer.
ini_set('display_errors','0');
error_reporting(0);
mysqli_report(MYSQLI_REPORT_OFF);
define('_GNUBOARD_',true);
require '/var/www/dcwx/data/dbconfig.php';
$db=new mysqli(G5_MYSQL_HOST,G5_MYSQL_USER,G5_MYSQL_PASSWORD,G5_MYSQL_DB);
if($db->connect_errno||!$db->set_charset('utf8mb4'))exit(1);
$members=$db->query("SELECT mb_no AS source_no,mb_id AS source_id,mb_email AS email,(mb_email_certify IS NOT NULL AND mb_email_certify<>'0000-00-00 00:00:00') AS certified,(mb_leave_date<>'' OR mb_intercept_date<>'') AS inactive FROM g5_member ORDER BY mb_no");
$profiles=$db->query("SELECT mb_id AS source_id,identifier FROM g5_member_social_profiles WHERE provider='google'");
if(!$members||!$profiles)exit(1);
echo json_encode(['members'=>$members->fetch_all(MYSQLI_ASSOC),'google'=>$profiles->fetch_all(MYSQLI_ASSOC)],JSON_THROW_ON_ERROR);
$db->close();
