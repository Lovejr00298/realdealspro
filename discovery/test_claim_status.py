import unittest
from claim_status import classify
class ClaimStatusTest(unittest.TestCase):
 def test_activity_not_payment(self):
  self.assertEqual(classify({'docketText':'Motion for Surplus'})['claim_activity'],'active_claim')
  self.assertEqual(classify({'status':'Order Disbursing'})['claim_activity'],'active_claim')
  self.assertEqual(classify({'status':'Surplus Disbursed'})['claim_activity'],'disbursed')
 def test_negated_and_missing(self):
  self.assertEqual(classify({'docket_text':'No claim filed. Not disbursed'})['claim_status'],'unverified')
  self.assertEqual(classify({})['claim_status'],'unverified')
if __name__=='__main__':unittest.main()
